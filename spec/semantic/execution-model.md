# 执行模型

## 规则

### 执行阶段

* 完整检查流程依次经过解析、静态检查和运行，解析与静态检查全部通过后才开始运行。
* 运行时模式只做语法分析后执行。
* 严格检查或编译模式会在运行前对所有模块进行完整语义分析。
* 静态检查会发现未定义名称、重复声明、不可变名称赋值、上下文错误、确定性赋值错误、缺少返回等问题，详见`names-and-scopes.md`、`definite-assignment.md`、`return-analysis.md`、`modules-and-imports.md`。
* 运行时错误取决于运行时的值或操作，例如除零、下标错误、调用不可调用的值、成员不存在、`native`首参数不是字符串。
* 遇到运行时错误时，应立即终止程序，不能用错误对象传播机制处理。详见`diagnostics.md`。

### 顶层初始化

* 全局顶层语句按源码顺序执行。
* 全局、模块作用域中提升的声明按`declarations-and-hoisting.md`处理。
* 顶层没有调用方，不允许`return`。
* 顶层的`?`发现错误对象时由VM报告并终止。
* 模块的初始化见`modules-and-imports.md`。

### 调用帧与错误传播

* 每次函数、方法或匿名函数调用都有自己的帧
* 函数帧用于保存本次调用的参数和局部变量。
* 函数帧在调用返回后结束。
* 类体整体作为初始化帧执行，类的`.new(...)`运行该帧。
* `init`块只是类体中的作用域，不是单独的调用帧。详见`classes-and-init.md`。
* `?`发现错误对象时，当前帧立即返回原对象，后续语句不执行。
* 匿名函数中的`?`只退出匿名函数帧。
* 类初始化中的`?`让`.new(...)`返回错误对象。
* 帧内传播不会调用`@error()`。详见`error-handling.md`。
* 错误对象要沿调用链继续传播，每个调用方都理应在自己的调用表达式后使用`?`。
* 未处理到全局或模块顶层时，VM才调用一次`@error()`输出信息。

### 终止与退出码

* 正常结束的退出码为0。
* 运行时错误、`panic;`和顶层未处理的`?`错误退出码为1。
* 解析错误和静态错误退出码为2。
* `panic`语句不可捕获，执行到它立即终止程序并以退出码1结束。
* `panic`语句不能由`?`处理。
* 诊断写入stderr，正常输出写入stdout。诊断格式见`diagnostics.md`。

## 正确示例

```stamon
// 全局初始化语句按源码顺序执行
def base = 10;
func add(value) => base + value;

println(add(5)); // 15
```

```stamon
// ?只退出发现错误对象的当前帧
class Err {
    func @is_error() => true;
}

func inner(value) {
    def result = value?;
    return result + 1;
}

func outer() {
    def result = inner(Err.new());
    return result?;
}

def value = outer();
println(value.@is_error()); // true
```

```stamon
// 模块在首次导入时初始化一次
module settings {
    println("初始化settings");
    def retries = 3;
}

import settings;
println(settings.retries); // 3
```

## 错误示例

```stamon
// 完整静态检查会在运行前阻止程序执行
def value;
println(value);
```

```stamon
// 普通函数的正常路径必须返回或panic
func choose(flag) {
    if flag { return 1; }
}
```

```stamon
// 除零是运行时错误，不能用?捕获
println(1 / 0);
```

```stamon
// panic;立即终止程序且不能由调用方捕获
func fail() {
    panic;
}

fail();
```

```stamon
// 模块顶层未处理的?错误会终止初始化和后续程序
class Err {
    func @is_error() => true;
    func @error() => "初始化失败";
}

module settings {
    Err.new()?;
    println("不会执行");
}

import settings;
println("导入后的语句也不会执行");
```
