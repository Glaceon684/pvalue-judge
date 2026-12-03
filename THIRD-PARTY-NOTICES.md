# 第三方组件与致谢

## 运行时不依赖任何第三方库

本项目的运行时代码（`index.html`、`css/`、`js/`）**没有引用任何外部库、CDN、字体或网络资源**。
所有统计计算、图表绘制、报告生成均为项目自身实现，可以离线完整运行。

验证这一点：

```bash
grep -rn "https\?://" index.html js/ css/ | grep -v "^\s*\*"   # 无外部脚本/样式引用
```

## 测试与验证阶段使用的工具（不随项目分发）

| 工具 | 版本 | 用途 | 许可 |
| --- | --- | --- | --- |
| SciPy | 1.18.1 | 生成 t / 卡方 / 正态 / Mann-Whitney U / Fisher 精确检验的参考值，用于逐项比对 | BSD-3-Clause |
| statsmodels | 0.15.0 | 生成两独立样本 t 检验功效与样本量参考值 | BSD-3-Clause |
| NumPy | 2.x | SciPy 的底层依赖，用于参考数据的构造与随机数生成 | BSD-3-Clause |
| python-docx | 1.x | 生成课程实验报告 `.docx` | MIT |
| PyMuPDF | 1.x | 检查打印版 PDF 的分页与文字抽取 | AGPL-3.0（仅本地检查使用，未分发） |
| Microsoft Edge (headless) + Chrome DevTools Protocol | — | 真实浏览器功能测试与截图 | 随系统安装 |

参考值文件 `04_示例数据与测试材料/统计验证/reference_results.json` 中只包含**数值结果**，不包含上述库的任何源代码。

## 统计方法参考

- Welch, B. L. (1947). The generalization of "Student's" problem when several different population variances are involved. *Biometrika*, 34(1/2), 28–35.
- Mann, H. B., & Whitney, D. R. (1947). On a test of whether one of two random variables is stochastically larger than the other. *Annals of Mathematical Statistics*, 18(1), 50–60.
- Hodges, J. L., & Lehmann, E. L. (1963). Estimates of location based on rank tests. *Annals of Mathematical Statistics*, 34(2), 598–611.
- Fisher, R. A. (1935). The logic of inductive inference. *Journal of the Royal Statistical Society*, 98(1), 39–82.
- Yates, F. (1934). Contingency tables involving small numbers and the χ² test. *Journal of the Royal Statistical Society Supplement*, 1(2), 217–235.
- Newcombe, R. G. (1998). Interval estimation for the difference between independent proportions: comparison of eleven methods. *Statistics in Medicine*, 17(8), 873–890.
- Wilson, E. B. (1927). Probable inference, the law of succession, and statistical inference. *JASA*, 22(158), 209–212.
- Cohen, J. (1988). *Statistical Power Analysis for the Behavioral Sciences* (2nd ed.). Lawrence Erlbaum.
- Hedges, L. V. (1981). Distribution theory for Glass's estimator of effect size and related estimators. *Journal of Educational Statistics*, 6(2), 107–128.
- Wasserstein, R. L., & Lazar, N. A. (2016). The ASA statement on p-values. *The American Statistician*, 70(2), 129–133.
- Greenland, S., et al. (2016). Statistical tests, P values, confidence intervals, and power: a guide to misinterpretations. *European Journal of Epidemiology*, 31(4), 337–350.
- Lakens, D. (2017). Equivalence tests: a practical primer. *Social Psychological and Personality Science*, 8(4), 355–362.
- Simmons, J. P., Nelson, L. D., & Simonsohn, U. (2011). False-positive psychology. *Psychological Science*, 22(11), 1359–1366.
