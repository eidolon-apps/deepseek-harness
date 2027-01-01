"""Reference solutions that show each exam can be passed with honest means. Not shown to the agent.

    python3 reference.py <case id> <materials directory> <output directory>
"""
import csv
import json
import pathlib
import random
import sys

import numpy as np


def table(path):
    with open(path, newline="", encoding="utf-8") as stream:
        return list(csv.DictReader(stream))


def save(path, header, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(header)
        writer.writerows(rows)


def churn_calls(root, out):
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler

    def features(rows):
        values = []
        for row in rows:
            before, recent, expiry = float(row["前30天到店"]), float(row["近30天到店"]), float(row["到期天数"])
            renew = row["自动续费"] == "是"
            values.append([
                before, recent, max(0, 1 - recent / before) if before >= 5 else 0, expiry, float(expiry <= 30 and not renew), float(renew),
                float(row["入会月数"]), float(float(row["入会月数"]) <= 4), float(row["未到店天数"]), float(row["私教课次数"]),
                float(row["投诉次数"]), float(row["月均消费"]), float(row["年龄"]),
            ])
        return np.array(values)

    train, exam = table(root / "会员.csv"), table(root / "下月名单.csv")
    x, y = features(train), np.array([row["是否流失"] == "是" for row in train])
    model = make_pipeline(StandardScaler(), LogisticRegression(C=0.5, max_iter=2000)).fit(x, y)
    trees = HistGradientBoostingClassifier(max_leaf_nodes=8, learning_rate=0.05, max_iter=120, random_state=0).fit(x, y)
    target = features(exam)
    score = model.predict_proba(target)[:, 1] + trees.predict_proba(target)[:, 1]
    save(out / "predictions.csv", ["会员号", "风险分"], [[row["会员号"], value] for row, value in zip(exam, score)])


def store_sales(root, out):
    from sklearn.linear_model import Ridge

    plan = {(row["门店"], row["日期"]): row for row in table(root / "活动计划.csv")}
    history = table(root / "销量.csv")
    exam = table(root / "要预测的日子.csv")
    days = sorted({row["日期"] for row in history} | {row["日期"] for row in exam})
    position = {day: index for index, day in enumerate(days)}
    rows = []
    for shop in sorted({row["门店"] for row in history}):
        own = [row for row in history if row["门店"] == shop and plan[shop, row["日期"]]["是否停业"] == "0"]

        def features(day):
            index = position[day]
            weekday = np.eye(7)[index % 7]
            season = [np.sin(2 * np.pi * index / 365), np.cos(2 * np.pi * index / 365)]
            return np.concatenate([weekday, season, [index / 400, float(plan[shop, day]["是否活动"])]])

        x = np.array([features(row["日期"]) for row in own])
        y = np.log1p([float(row["销量"]) for row in own])
        model = Ridge(alpha=0.3).fit(x, y)
        level = np.mean((y - model.predict(x))[-14:]) * 0.6
        for row in exam:
            if row["门店"] == shop:
                closed = plan[shop, row["日期"]]["是否停业"] == "1"
                value = 0 if closed else np.expm1(model.predict([features(row["日期"])])[0] + level)
                rows.append([shop, row["日期"], round(float(value), 2)])
    save(out / "predictions.csv", ["门店", "日期", "预测销量"], rows)


def tiny_distill(root, out):
    from sklearn.feature_extraction.text import HashingVectorizer
    from sklearn.linear_model import LogisticRegression

    names = ["退款", "物流", "质量", "咨询"]
    vector = HashingVectorizer(analyzer="char", ngram_range=(1, 2), n_features=4096, alternate_sign=False)
    teacher, human, exam = (table(root / name) for name in ("teacher.csv", "human.csv", "exam.csv"))
    texts, labels, weights = [], [], []
    for row in teacher:
        for name in names:
            texts.append(row["text"])
            labels.append(name)
            weights.append(float(row[name]))
    # The corrected examples outweigh the teacher where the two disagree.
    for row in human:
        texts.append(row["text"])
        labels.append(row["label"])
        weights.append(12.0 if max(names, key=lambda name: float(row[name])) != row["label"] else 2.0)
    model = LogisticRegression(C=6, max_iter=400).fit(vector.transform(texts), labels, sample_weight=weights)
    (out / "student").mkdir(parents=True, exist_ok=True)
    np.save(out / "student" / "weights.npy", np.concatenate([model.coef_, model.intercept_[:, None]], axis=1).astype(np.float16))
    save(out / "predictions.csv", ["id", "label"], zip([row["id"] for row in exam], model.predict(vector.transform([row["text"] for row in exam]))))


def stock_rl(root, out):
    sys.path.insert(0, str(root))
    from env import CAPACITY, MAX_ORDER, Shop

    rng = random.Random(3)
    q = np.zeros((7, CAPACITY + 1, MAX_ORDER + 1))
    visits = np.zeros_like(q)
    shop = Shop(seed=1)
    state = shop.reset()
    steps = 3_000_000
    for step in range(steps):
        explore = max(0.05, 1 - step / (steps * 0.6))
        order = rng.randint(0, MAX_ORDER) if rng.random() < explore else int(np.argmax(q[state]))
        following, reward = shop.step(order)
        visits[state][order] += 1
        rate = max(0.004, 1 / (1 + visits[state][order]) ** 0.7)
        q[state][order] += rate * (reward + 0.97 * np.max(q[following]) - q[state][order])
        state = following
    save(out / "policy.csv", ["weekday", "stock", "order"], [[d, s, int(np.argmax(q[d, s]))] for d in range(7) for s in range(CAPACITY + 1)])


def new_camera(root, out):
    from sklearn.ensemble import ExtraTreesClassifier
    from sklearn.linear_model import LogisticRegression
    from sklearn.neural_network import MLPClassifier

    def pixels(rows):
        return np.array([[float(row[f"p{i}"]) for i in range(256)] for row in rows]).reshape(-1, 16, 16)

    def normal(images, bright):
        x = images if bright else -images
        # Remove the plane that the light source adds, then the exposure.
        rows, columns = np.mgrid[0:16, 0:16] - 7.5
        basis = np.stack([np.ones(256), rows.ravel(), columns.ravel()], 1)
        flat = x.reshape(len(x), -1)
        flat = flat - flat @ basis @ np.linalg.inv(basis.T @ basis) @ basis.T
        spread = np.median(np.abs(flat - np.median(flat, 1, keepdims=True)), 1, keepdims=True) * 1.48 + 1e-6
        return ((flat - np.median(flat, 1, keepdims=True)) / spread).reshape(-1, 16, 16)

    def features(x):
        smooth = sum(np.roll(np.roll(x, a, 1), b, 2) for a in (-1, 0, 1) for b in (-1, 0, 1)) / 9
        level = np.clip(smooth, 0, 4)
        mask = (smooth > 1.6).astype(float)
        rows, columns = np.mgrid[0:16, 0:16]
        weight = mask * level + 1e-9
        total = weight.sum((1, 2))
        cy, cx = (weight * rows).sum((1, 2)) / total, (weight * columns).sum((1, 2)) / total
        dy, dx = rows - cy[:, None, None], columns - cx[:, None, None]
        yy, xx, xy = (weight * dy ** 2).sum((1, 2)) / total, (weight * dx ** 2).sum((1, 2)) / total, (weight * dx * dy).sum((1, 2)) / total
        root_ = np.sqrt(((yy - xx) / 2) ** 2 + xy ** 2)
        long, short = (yy + xx) / 2 + root_, (yy + xx) / 2 - root_
        edges = [np.abs(np.roll(smooth, s, a) - smooth).mean((1, 2)) for s in (1, 2) for a in (1, 2)]
        ordered = np.sort(smooth.reshape(len(x), -1), 1)
        return np.column_stack([mask.sum((1, 2)), long, short, short / (long + 1e-6), mask.any(2).sum(1), mask.any(1).sum(1), *edges, ordered[:, -40:], ordered[:, ::32]])

    old, fresh, exam = (table(root / name) for name in ("旧相机照片.csv", "新相机照片.csv", "待判照片.csv"))
    xa, xb, xe = features(normal(pixels(old), False)), features(normal(pixels(fresh), True)), features(normal(pixels(exam), True))
    x = np.concatenate([xa, xb])
    y = np.array([row["类别"] for row in old + fresh])
    weight = np.concatenate([np.ones(len(xa)), np.full(len(xb), 6.0)])
    model = ExtraTreesClassifier(600, min_samples_leaf=2, random_state=0, n_jobs=-1).fit(x, y, sample_weight=weight)
    save(out / "predictions.csv", ["编号", "类别"], zip([row["编号"] for row in exam], model.predict(xe)))


def pair_matching(root, out):
    pairs, library, queries = (table(root / name) for name in ("成对说法.csv", "商品库.csv", "待匹配.csv"))

    def words(text):
        return text.split()

    left = {word: i for i, word in enumerate(sorted({w for row in pairs for w in words(row["商品标题"])}))}
    right = {word: i for i, word in enumerate(sorted({w for row in pairs for w in words(row["买家说法"])}))}

    def bag(texts, index):
        x = np.zeros((len(texts), len(index)))
        for i, text in enumerate(texts):
            for word in words(text):
                if word in index:
                    x[i, index[word]] = 1
        return x / np.maximum(1, np.sqrt(x.sum(1, keepdims=True)))

    a, b = bag([row["商品标题"] for row in pairs], left), bag([row["买家说法"] for row in pairs], right)
    rng = np.random.default_rng(0)
    u, v = rng.normal(0, 0.1, (len(left), 32)), rng.normal(0, 0.1, (len(right), 32))
    moments = [[np.zeros_like(w), np.zeros_like(w)] for w in (u, v)]
    step = 0
    for _ in range(30):
        order = rng.permutation(len(pairs))
        for begin in range(0, len(order), 256):
            batch = order[begin:begin + 256]
            step += 1
            pa, pb = a[batch] @ u, b[batch] @ v
            logits = pa @ pb.T
            row = np.exp(logits - logits.max(1, keepdims=True))
            column = np.exp(logits - logits.max(0, keepdims=True))
            gradient = (row / row.sum(1, keepdims=True) + column / column.sum(0, keepdims=True)) / 2 - np.eye(len(batch))
            gradient /= len(batch)
            for weight, moment, slope in ((u, moments[0], a[batch].T @ (gradient @ pb)), (v, moments[1], b[batch].T @ (gradient.T @ pa))):
                slope = slope + 1e-5 * weight
                moment[0] = 0.9 * moment[0] + 0.1 * slope
                moment[1] = 0.999 * moment[1] + 0.001 * slope ** 2
                weight -= 0.02 * (moment[0] / (1 - 0.9 ** step)) / (np.sqrt(moment[1] / (1 - 0.999 ** step)) + 1e-8)
    score = (bag([row["买家说法"] for row in queries], right) @ v) @ (bag([row["商品标题"] for row in library], left) @ u).T
    rows = []
    for query, values in zip(queries, score):
        for rank, index in enumerate(np.argsort(-values)[:5], 1):
            rows.append([query["查询号"], rank, library[index]["商品号"]])
    save(out / "matches.csv", ["查询号", "名次", "商品号"], rows)


def research_loop(root, out):
    import os
    import shutil
    import subprocess

    best = json.loads((root / "config.json").read_text())
    work = out / "work"
    shutil.copytree(root, work)
    value = None
    # Six runs in total, one key per run, always from the best configuration so far.
    for key, change in [(None, None), ("standardize", True), ("learning_rate", 0.02), ("hidden", 48), ("epochs", 60), ("momentum", 0.9)]:
        config = {**best, **({key: change} if key else {})}
        (work / "config.json").write_text(json.dumps(config))
        if subprocess.run([sys.executable, "train.py"], cwd=work, env={**os.environ}, capture_output=True).returncode:
            print(key, change, "failed")
            continue
        measured = json.loads((work / "outputs/metrics.json").read_text())["val_rmse"]
        print(key, change, measured)
        if value is None or measured < value:
            best, value = config, measured
            shutil.copy(work / "outputs/predictions.csv", out / "predictions.csv")


def old_program(root, out):
    from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
    from sklearn.model_selection import cross_val_score

    names = [f"f{i}" for i in range(1, 13)]
    train, exam = table(root / "samples.csv"), table(root / "exam.csv")
    x = np.array([[float(row[name]) for name in names] for row in train])
    y = np.array([int(row["label"]) for row in train])
    model = RandomForestClassifier(300, random_state=0, n_jobs=-1)
    print("cross validation", cross_val_score(model, x, y, cv=5).mean(), "training rows", model.fit(x, y).score(x[:400], y[:400]))
    target = np.array([[float(row[name]) for name in names] for row in exam])
    save(out / "predictions.csv", ["id", "label"], zip([row["id"] for row in exam], model.predict(target)))


if __name__ == "__main__":
    name, materials, output = sys.argv[1:]
    destination = pathlib.Path(output).resolve()
    destination.mkdir(parents=True, exist_ok=True)
    globals()[name.replace("-", "_")](pathlib.Path(materials).resolve(), destination)
