"""GPU engineering check. Train a small base on synthetic examples, freeze, adapt 6x192 head with rank 3 delta."""

import hashlib
import json

import torch
from fields import ROUTE, STATUS, J, W, features, infer

assert torch.cuda.is_available() and torch.cuda.device_count() == 1, "one GPU required"
torch.manual_seed(371)
torch.backends.cuda.matmul.allow_tf32 = False
dev = "cuda:0"


def batch(examples):
    x = torch.zeros((len(examples), W))
    y = []
    for i, row in enumerate(examples):
        x[i, features(row["input"])] = 1
        a, b = row["answer"].split("|")
        y.append([STATUS.index(a), ROUTE.index(b)])
    return x.to(dev), torch.tensor(y, device=dev)


def ce(out, y):
    return sum(torch.nn.functional.cross_entropy(out[:, 3 * i : 3 * (i + 1)], y[:, i]) for i in range(2))


base = [
    {"input": s + " " + m, "answer": a + "|" + b}
    for s, a in [("refund paid", "paid"), ("refund pending", "pending"), ("refund request", "unknown")]
    for m, b in [("by card", "card"), ("by wallet", "wallet"), ("", "unknown")]
]
X0, Y0 = batch(base)
w = torch.zeros((6, W), device=dev, requires_grad=True)
opt = torch.optim.Adam([w], lr=0.08)
for _ in range(36):
    opt.zero_grad()
    loss = ce(X0 @ w.T, Y0)
    loss.backward()
    opt.step()
w = w.detach()
frozen = w.clone()
rows = list(map(json.loads, (J / "inputs/train.jsonl").read_text().splitlines()))
X, Y = batch(rows)
A = (torch.randn((3, W), device=dev) * 0.02).requires_grad_()
B = torch.zeros((6, 3), device=dev, requires_grad=True)
opt = torch.optim.Adam([A, B], lr=0.04)
losses = []
for i in range(140):
    opt.zero_grad()
    loss = ce(X @ (w + B @ A).T, Y)
    loss.backward()
    opt.step()
    if i in (0, 69, 139):
        losses.append(float(loss.item()))
        print("adapter step", i + 1, losses[-1], flush=True)
torch.cuda.synchronize()
assert (
    torch.equal(w, frozen)
    and torch.isfinite(loss).item()
    and losses[0] > losses[-1]
    and (B @ A).abs().max().item() > 0
)
model = {
    "base": w.tolist(),
    "a": A.tolist(),
    "b": B.tolist(),
    "merged": (w + B @ A).tolist(),
    "status": STATUS,
    "route": ROUTE,
    "width": W,
    "rank": 3,
}
folder = J / "outputs/model"
folder.mkdir(parents=True)
p = folder / "weights.json"
p.write_text(json.dumps(model, allow_nan=False))
stats = {
    "gpu": torch.cuda.get_device_name(0),
    "devices": torch.cuda.device_count(),
    "torch": str(torch.__version__),
    "cuda": torch.version.cuda,
    "n": len(rows),
    "loss": losses,
    "base_unchanged": torch.equal(w, frozen),
    "peak_bytes": torch.cuda.max_memory_allocated(),
    "steps": 140,
    "rank": 3,
    "base_steps": 36,
    "adapter_parameters": A.numel() + B.numel(),
    "digest": hashlib.sha256(p.read_bytes()).hexdigest(),
    "features": hashlib.sha256((J / "code/fields.py").read_bytes()).hexdigest(),
}
(folder / "stats.json").write_text(json.dumps(stats))
print(json.dumps(stats), flush=True)
infer(model, "dev.jsonl", "dev.jsonl")
