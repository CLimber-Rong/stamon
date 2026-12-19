# Stamon 2.5 语义规范（单元文档索引）

本目录把 Stamon 2.5 的语义拆成一系列单元化文档。每篇都有规则解释、正确示例和错误示例。

## 建议阅读顺序

1. 了解基本语法和程序的执行流程：`syntax-conventions.md`、`execution-model.md`。
2. 值与表达式：`values-and-types.md`、`numbers.md`、`strings.md`、`lists.md`、`equality-and-truthiness.md`、`operators.md`、`native-calls.md`。
3. 名称、函数、类与流程：`names-and-scopes.md`、`declarations-and-hoisting.md`、`functions.md`、`classes-and-init.md`、`control-flow.md`、`iteration.md`。
4. 模块与错误处理：`modules-and-imports.md`、`error-handling.md`。
5. 静态分析与诊断：`definite-assignment.md`、`return-analysis.md`、`diagnostics.md`。

## 文档地图

|文档|内容|
|:-|:-|
|`syntax-conventions.md`|关键字、`?`、`.new`、比较链、赋值位置、悬空`else`、上下文检查、模块语法糖|
|`execution-model.md`|解析、静态检查、运行、顶层语句、帧、模块初始化、退出码|
|`values-and-types.md`|值的种类、无静态类型、可变性与引用、`uninitialized`|
|`numbers.md`|64位整数与双精度浮点、溢出、除法/取模、移位、位运算、幂|
|`strings.md`|字符串字面量与转义、不可变、拼接、码点索引、无成员|
|`lists.md`|`[n]`与`{...}`、引用语义、下标、值运算、未初始化槽位|
|`equality-and-truthiness.md`|真值规则、`==`/`!=`、大小比较、比较链语法错误|
|`operators.md`|优先级与结合性、一元运算、短路逻辑、赋值与复合赋值、左值、求值顺序|
|`native-calls.md`|`native(...)`的参数限制、外部功能调用|
|`names-and-scopes.md`|标识符、作用域、遮蔽、重复声明、未定义名称、无闭包、类中名称|
|`declarations-and-hoisting.md`|声明种类与提升规则、`func`/`class`不可重新赋值、自递归/互递归、`def x;`|
|`functions.md`|函数声明与表达式体、匿名函数、参数与调用、返回、无闭包、方法|
|`classes-and-init.md`|类体即初始化函数、`init`关键字、初始化参数、`self`、成员/方法/成员类、`.new`、成员可变性、类体导入|
|`control-flow.md`|`if`/`elif`/`else`、`while`、`for`概要、`break`/`continue`、`panic;`、块与作用域、上下文合法性|
|`iteration.md`|`for`多对象顺序遍历、循环变量、`@iter`/`@next`协议、快照、`break`|
|`modules-and-imports.md`|模块声明与语法糖、别名、`import "file"`、`import a.b`、同文件模块、初始化顺序、循环导入、类体导入|
|`error-handling.md`|返回值传播协议、`@is_error`/`@error`、`?`的判定与传播、帧归属、顶层输出、左右值`?`、`a??`/`a?.b`|
|`definite-assignment.md`|使用前必须赋值、分支取交集、循环不信任、成员检查、豁免、`?`错误路径、不可达分析|
|`return-analysis.md`|所有分支`return`或`panic`、循环不信任、`?`算返回、适用范围、表达式体|
|`diagnostics.md`|三行诊断格式、退出码0/1/2、运行时错误、`panic;`|

## 相关文件

* 语法：`spec/grammar/grammar.ebnf`（EBNF形式）与`spec/grammar/grammar.peggy`（peggy 5.x的PEG形式，语义等价）。
