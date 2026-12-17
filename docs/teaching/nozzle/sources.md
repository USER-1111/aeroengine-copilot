# 巡航喷口课｜数据、接口与验收清单

**E04 · v1.0 · 2026-12-14 核对**  
本课仅使用教学参考仿真量。数值来自软件求解，不能作为真实型号实测性能。

## 版本与可用范围

| 依据 | 当前可用内容 | 使用限制 |
|---|---|---|
| [#40 第一堂课](https://github.com/USER-1111/aeroengine-copilot/issues/40) | 预测、改图、三档门槛、两条解法的研究建议 | 导师尚需复核参考图与误解样例 |
| [main 原始表](https://github.com/USER-1111/aeroengine-copilot/blob/db22bdd2daed28aae30b81bf9e2968f6f5d46205/demo/tools/nozzle_reference_validation.json) | 固定提交 db22bdd，读取 fit 的五行 | 不混入留出点、插值点或其他工况 |
| [#41 评审记录](https://github.com/USER-1111/aeroengine-copilot/pull/41#issuecomment-7670845826) 与 [报告](https://github.com/USER-1111/aeroengine-copilot/blob/1dacc8599a65fddfaab12bea0c361f7c6e9ed5e5/docs/ai_sim_feasibility_report.md) | 增加门槛变化回归用例 | PR 仍开放，报告中的代理预测不作标准答案 |
| [扩展表](https://github.com/USER-1111/aeroengine-copilot/blob/1dacc8599a65fddfaab12bea0c361f7c6e9ed5e5/experiments/ai_sim_feasibility/pycycle_multi_cruise_validation.json) | #41 快照 1dacc85，45 个拟合点、8 个留出点 | 进阶备选；基础课没有展示出口速度，学生无需引用 |

主表使用 OpenMDAO 3.45.2、om-pycycle 4.4.0，例程 high_bypass_turbofan.py 的 OD_full_pwr。固定 35,000 ft、Ma 0.80、T4 2857 °R。面积百分比为 ratio × 100，流量取 inlet_flow_kg_s，净推力取 net_thrust_kN。参考键采用提交号、fit 和 ratio。展示可舍入，比较一律使用原始值。

#41 扩展表使用 OpenMDAO 3.41.0、om-pycycle 4.4.0。同一参考高度和马赫数下，面积 100% → 102% 时外涵出口速度约 312.394 → 312.043 m/s。若启用该表，由 C 复核版本、工况与单位，另存数据来源。观测到速度变化仍不足以认定唯一机理。

## 如何复核

1. 在 [用例表](cases.csv) 中按 min_thrust_kN 逐行计算。数组用竖线分隔。状态 infeasible 时合格集合和最优档留空，不能写成 0%。
2. 用 [两条路径](graph.md) 分别计算，核对 feasible_pct、best_pct 与 status。先跑 T01–T03，再将 T02 的门槛改为 T04，确保旧答案失效。
3. 99% 参考值 26.280829 kN，三次拟合约 26.303358 kN，差约 22.53 N。26.30 kN 下拟合会误放行，26.28 kN 下参考值本就合格。禁止永久排除 99%。41 档及连续最优解须另行验证。

## 可复现检查

使用 Python 3.9 或更高版本的标准库。在仓库根目录将下段保存为临时脚本，运行 `python check_nozzle.py`。保留断言检查。只下载教学包时，需先将上方主表按原路径放入仓库。本检查回放参考数据，不启动求解器。

```python
import csv
import json
from pathlib import Path

root = Path("docs/teaching/nozzle")
data = json.loads(Path("demo/tools/nozzle_reference_validation.json").read_text(encoding="utf-8"))
with (root / "cases.csv").open(encoding="utf-8-sig", newline="") as f:
    cases = list(csv.DictReader(f))
assert [c["case_id"] for c in cases] == ["T01", "T02", "T03", "T04"]
samples = {round(r["ratio"] * 100): r for r in data["fit"]}
assert len(data["fit"]) == 5 and set(samples) == set(range(98, 103))
assert all(r["ratio"] == a / 100 for a, r in samples.items())
for c in cases:
    assert data["flight"]["altitude_ft"] == int(c["altitude_ft"])
    assert data["flight"]["mach"] == float(c["mach"])
    assert data["flight"]["turbine_inlet_temperature_degR"] == float(c["t4_degR"])
    candidates = list(map(int, c["candidates_pct"].split("|")))
    assert candidates == sorted(samples)
    limit = float(c["min_thrust_kN"])
    flow = lambda a: samples[a]["inlet_flow_kg_s"]
    valid = [a for a in candidates if samples[a]["net_thrust_kN"] >= limit]
    best = max(valid, key=flow, default=None)
    ordered = sorted(candidates, key=flow, reverse=True)
    first = next((a for a in ordered if samples[a]["net_thrust_kN"] >= limit), None)
    assert best == first
    assert "|".join(map(str, valid)) == c["feasible_pct"]
    assert ("" if best is None else str(best)) == c["best_pct"]
    assert c["status"] == ("infeasible" if best is None else "optimal")
    print(c["case_id"], c["status"], c["best_pct"] or "-")
```

预期输出如下。断言失败时先核对主表提交号、输入工况与单位，禁止直接改写预期答案以消除失败。

```text
T01 optimal 100
T02 optimal 98
T03 infeasible -
T04 optimal 99
```

## 联调交接

| 项目 | 当前状态 | 负责人及验收 |
|---|---|---|
| 五档参考表 | 可离线读取 | C 核对数据与输入，E 复算用例 |
| 预测、提示与下载 | 独立 v0.2 原型已有，未随本目录提交 | B 确认预测前隐藏读数，复测无提示 |
| 图编辑、路径复算 | 本目录提供规则，集成待验证 | A、B 保留两版图，D 返回输入、样本键、单位和状态 |
| 工具调用与缺失值 | 接口待 D 确认 | 区分成功、缺测、超界、计算失败；只有完整证据才判无解 |
| 外部模型服务 | 首课不依赖，接入情况待核 | D 核实接口可用性，不用模型生成参考数字 |

导出建议保留 id、version、caseId、reference、logs，另记题号、门槛、实际读数、原话、系统推断、学生确认、提示、改图版本和耗时。离线回放标记为回放，不填虚构调用号。联调记录按用例保存实际输出、版本、日期和复核人。

### 异常与版本处理

数据不全、工况超界、工具失败均不得自动转为 infeasible。若工具给出的拟合值和基准值跨越门槛，保留两条带来源的结果，暂停该轮自动归因，请 C 复核。更换数据源时同时更新 [题面](lesson.md)、[路径说明](graph.md)、[用例表](cases.csv) 和 [评分样例](rubric.md)，在 PR 中说明适用范围与答案变化。
