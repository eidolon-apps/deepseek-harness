"""Single-token supervised tuning of a cached causal language model on one GPU."""

import hashlib
import json
import math
import re
from pathlib import Path


ARTIFACT = "student.safetensors"


def cache_key(model, revision):
    """Only accept a named Hub repository at a full commit, never a URL or local path."""
    name = r"[a-zA-Z0-9][a-zA-Z0-9_.-]*"
    if not re.fullmatch(name + "/" + name, model) or not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Supply owner/model and a full commit hash.")
    return f"llm/{model}/{revision}"


def configuration(args):
    """Require each method's settings explicitly, including which parameters will update."""
    cache_key(args["model"], args["revision"])
    labels = args["classes"]
    if not isinstance(labels, list) or len(set(labels)) < 2 or len(set(labels)) != len(labels):
        raise ValueError("Supply distinct training classes.")
    if not all(isinstance(label, str) and label.strip() for label in labels) or not args["instruction"].strip():
        raise ValueError("Each class and the task instruction must be nonempty.")
    keys = {"model", "revision", "classes", "method", "seed", "instruction", "lr"}
    if "priority_label" in args or "miss_cost" in args:
        keys.update({"priority_label", "miss_cost"})
        cost = args.get("miss_cost")
        if (args.get("priority_label") not in labels or type(cost) not in (int, float)
                or not math.isfinite(cost) or cost <= 1):
            raise ValueError("Use a known priority label and a finite relative miss cost above one.")
    integers = {"epochs", "batch", "length"}
    if args["method"] == "lora":
        integers.add("rank")
    elif args["method"] != "last_layer":
        raise ValueError("Select lora or last_layer.")
    if set(args) != keys | integers or any(type(args[name]) is not int or args[name] < 1 for name in integers):
        raise ValueError("Check the method settings, batch size, sequence length, epochs and LoRA rank.")
    if type(args["seed"]) is not int or type(args["lr"]) not in (float, int) or not math.isfinite(args["lr"]) or args["lr"] <= 0:
        raise ValueError("Use an integer seed and a finite positive learning rate.")
    return args


def priority_adjustment(args, labels):
    """Apply the relative cost of missing one class to its logit, never to scores or reference labels."""
    if "priority_label" in args:
        return labels.index(args["priority_label"]), math.log(args["miss_cost"])
    return None


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def snapshot(path):
    """Bind the learned deltas to the exact base weights, tokenizer and model settings."""
    files = {p.name: digest(p) for p in sorted(path.iterdir()) if p.is_file() and not p.name.startswith(".")}
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def rows(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


class Student:
    """Tune a LoRA adapter or all parameters of the final decoder block. Keep other weights frozen."""

    def __init__(self, settings):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        self.args = args = configuration(settings)
        if torch.cuda.device_count() != 1 or not torch.cuda.is_bf16_supported():
            raise RuntimeError("Select one GPU with bfloat16 support.")
        torch.manual_seed(args["seed"])
        path = Path("/cache") / cache_key(args["model"], args["revision"])
        if not path.is_dir():
            raise ValueError("Stage this model revision in the connected site's model cache.")
        self.base = snapshot(path)
        self.labels = sorted(args["classes"])
        self.tokenizer = tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=True)
        encoded = [tokenizer.encode(label, add_special_tokens=False) for label in self.labels]
        if any(len(code) != 1 for code in encoded) or len({code[0] for code in encoded}) != len(encoded):
            raise ValueError("Choose distinct single-token class names for this tokenizer.")
        self.ids = [code[0] for code in encoded]
        if tokenizer.pad_token_id is None:
            tokenizer.pad_token = tokenizer.eos_token
        tokenizer.padding_side = "left"
        model = AutoModelForCausalLM.from_pretrained(
            path, local_files_only=True, use_safetensors=True, dtype=torch.bfloat16,
        ).cuda()
        self.parameters = model.num_parameters()
        model.requires_grad_(False)
        if args["method"] == "lora":
            from peft import LoraConfig, TaskType, get_peft_model

            model = get_peft_model(model, LoraConfig(
                r=args["rank"], lora_alpha=2 * args["rank"], bias="none",
                target_modules=["q_proj", "v_proj"], task_type=TaskType.CAUSAL_LM,
            ))
        else:
            model.model.layers[-1].float().requires_grad_(True)
        self.model = model
        self.trainable = {k: p for k, p in model.named_parameters() if p.requires_grad}

    def logits(self, texts):
        """Predict the token immediately after the instruction and example."""
        import torch

        prompt = self.args["instruction"] + "\nChoose one label: " + ", ".join(self.labels) + "\n"
        prompts = [prompt + text + "\nLabel:" for text in texts]
        encoded = self.tokenizer(prompts, padding=True, return_tensors="pt")
        if encoded.input_ids.shape[1] > self.args["length"]:
            raise ValueError("An input exceeds the approved token length. Increase length or prepare shorter inputs.")
        with torch.autocast("cuda", dtype=torch.bfloat16):
            out = self.model(**encoded.to("cuda"), use_cache=False, logits_to_keep=1)
        return out.logits[:, -1].float()

    def fit(self, records):
        import torch

        if not records:
            raise ValueError("Training rows are missing.")
        self.model.train()
        optimizer = torch.optim.AdamW(self.trainable.values(), lr=self.args["lr"])
        targets = dict(zip(self.labels, self.ids, strict=True))
        batch = self.args["batch"]
        planned = math.ceil(len(records) / batch) * self.args["epochs"]
        # Leave room for the final batch in the worker's 64-point display series.
        stride = max(1, math.ceil((planned - 1) / 63))
        steps = 0
        losses = []
        initial = {k: p.detach().clone() for k, p in self.trainable.items()}
        for epoch in range(self.args["epochs"]):
            order = torch.randperm(len(records)).tolist()
            total = 0.0
            for start in range(0, len(order), batch):
                chunk = [records[i] for i in order[start : start + batch]]
                labels = torch.tensor([targets[row["answer"]] for row in chunk], device="cuda")
                optimizer.zero_grad(set_to_none=True)
                loss = torch.nn.functional.cross_entropy(self.logits([row["input"] for row in chunk]), labels)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(self.trainable.values(), 1.0, error_if_nonfinite=True)
                optimizer.step()
                steps += 1
                batch_loss = loss.item()
                total += batch_loss * len(chunk)
                if (steps - 1) % stride == 0 or steps == planned:
                    print("EIDOLON_LOSS", steps, planned, batch_loss, flush=True)
            losses.append(total / len(records))
            print("epoch", epoch + 1, "steps", steps, "mean loss", losses[-1], flush=True)
        delta = math.sqrt(sum((p.detach() - initial[k]).square().sum().item() for k, p in self.trainable.items()))
        if not math.isfinite(delta) or delta == 0:
            raise RuntimeError("No student parameters changed.")
        return dict(
            gpu=torch.cuda.get_device_name(0), devices=torch.cuda.device_count(), torch=str(torch.__version__),
            cuda=torch.version.cuda, n=len(records), loss=losses, peak_bytes=torch.cuda.max_memory_allocated(),
            steps=steps, model=self.args["model"], revision=self.args["revision"], base=self.base,
            method=self.args["method"], parameters=self.parameters, update_l2=delta,
            trainable=sum(p.numel() for p in self.trainable.values()),
        )

    def save(self, directory, stats):
        from safetensors.torch import save_file

        directory.mkdir()
        weights = directory / ARTIFACT
        save_file(self.trainable, weights, metadata={"base": self.base, "settings": json.dumps(self.args, sort_keys=True)})
        stats["digest"] = digest(weights)
        (directory / "stats.json").write_text(json.dumps(stats, allow_nan=False))

    def load(self, directory):
        from safetensors import safe_open
        from safetensors.torch import load_file

        weights = directory / ARTIFACT
        with safe_open(weights, framework="pt") as artifact:
            metadata = artifact.metadata()
            if (metadata["base"] != self.base or json.loads(metadata["settings"]) != self.args
                    or set(artifact.keys()) != self.trainable.keys()):
                raise ValueError("Student weights do not match the base, settings or selected method.")
        self.model.load_state_dict(load_file(weights), strict=False)

    def predict(self, texts):
        import torch

        batch = self.args["batch"]
        self.model.eval()
        outputs = []
        adjustment = priority_adjustment(self.args, self.labels)
        with torch.inference_mode():
            for start in range(0, len(texts), batch):
                logits = self.logits(texts[start : start + batch])[:, self.ids]
                if adjustment is not None:
                    index, offset = adjustment
                    logits[:, index] += offset
                if not torch.isfinite(logits).all():
                    raise ValueError("Nonfinite prediction.")
                outputs.extend(self.labels[i] for i in logits.argmax(-1).tolist())
        return outputs

    def write(self, inputs, target):
        records = rows(inputs)
        outputs = self.predict([row["input"] for row in records])
        with target.open("x", encoding="utf-8") as stream:
            for row, output in zip(records, outputs, strict=True):
                stream.write(json.dumps({"id": row["id"], "output": output}) + "\n")
