# 航发智擎 · 巡航喷口教学包

成员 E｜教学设计与实验评估｜v1.0｜2026-12-14  
关联 [#40](https://github.com/USER-1111/aeroengine-copilot/issues/40) 与 [PR #41](https://github.com/USER-1111/aeroengine-copilot/pull/41)。目录为 docs/teaching/nozzle/。这是一组教学文档与测试数据，无需修改 demo/ 即可纸笔试教。请勿把含答案的完整目录直接发给学生。

## 提交清单

| 任务 | 文件 | 审查重点与配合人 |
|---|---|---|
| 入口 | [README.md](README.md) | E 检查目录、链接和版本 |
| E01 | [lesson.md](lesson.md) | C 校验工况，B 核对分段显隐 |
| E02 | [graph.md](graph.md) | A 核对两条路径，导师复核参考图 |
| E03 | [rubric.md](rubric.md)、[misconceptions.json](misconceptions.json) | E 与导师试评，A 检查暂缓判断 |
| E04 | [sources.md](sources.md)、[cases.csv](cases.csv) | C 核对原表，D 联调四例 |
| E05 | [overview.md](overview.md) | A 核对申报表述，区分已完成与计划 |

## 使用顺序

1. 教师按 lesson.md 分段发题。先收初答，再给读数。独立复测前撤去提示。
2. 按 graph.md 允许不同解法，依据 rubric.md 判分。候选误解示例均为虚构，不能当作试测数据。
3. 按 sources.md 复算四例。网页原型、学生原始记录和 PR #41 未合并代码均不在本次包内。

## 评审与联调

- [ ] A 确认目录与分工，C 复核五档数据，导师审阅解题图、误解样例与评分量表。
- [ ] B、D 确认网页与工具接入范围，记录未实现项。教学文档评审与功能联调分开验收。
- [ ] 本次提交范围为本目录八个文件。提交说明可用 `docs(teaching): add cruise nozzle lesson and assessment cases for #40`。
