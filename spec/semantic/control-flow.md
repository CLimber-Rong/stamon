# 控制流

## 规则

### 条件判断

* `if`、`elif`和`else`按顺序选择分支。
* 分支的每个条件按`equality-and-truthiness.md`判断，只有`false`、`unit`和数值意义的`0`为假。
* 条件只在前面的条件均为假时继续求值。
* 没有分支条件为真且没有备用分支时，不执行分支体。
* 条件中读取`uninitialized`会触发运行时`panic`，详见`lists.md`。

### 循环

* `while`在每轮开始重新求值条件，并按`equality-and-truthiness.md`判断。
* 循环条件为真时执行循环体，为假时退出。
* `for`依次遍历各迭代对象。
* `for`遍历顺序、循环变量和迭代协议见`iteration.md`。
* 循环体可能一次也不执行，因此不能依赖循环体赋值来保证循环后的变量已赋值，详见`definite-assignment.md`。

### 循环控制

* `break`立即退出最内层循环，并从循环后继续执行。
* `continue`结束本轮循环体剩余部分并开始下一轮；`while`重新判断条件，`for`进入下一次迭代并重新绑定循环变量。
* `break`和`continue`只能用于循环内；循环外使用是静态错误。

### 返回与终止

* `return`用于函数、方法、匿名函数和类初始化帧。
* 类初始化对返回语句的约束见`classes-and-init.md`。
* 全局或模块初始化代码中使用`return`是静态错误。
* 函数的返回路径见`return-analysis.md`。
* `panic`语句表示不可恢复的程序错误，其通常放在预期上绝不应该进入的代码分支中（例如开发者在一个函数内编写一个循环时，预期其一定会在循环体内返回，那么就可以在循环体下方编写`panic`语句）
* 执行到`panic`语句时立即终止程序，并输出包含`panic`位置的诊断，报告为运行时错误。诊断格式见`diagnostics.md`。

### 分支与静态分析

* 分支和循环内的语句仍进行静态检查，不做不可达代码分析；即使条件恒假，非法名称或未确定赋值仍是静态错误（开发者可以给变量赋予无意义的值，例如`unit`来规避确定性赋值分析，代价是开发者需要自行对该变量的初始化负责）。

## 正确示例

```stamon
// 条件按真值规则选择一个分支
def score = 85;

if score >= 90 {
    println("A");
} elif score >= 60 {
    println("pass");
} else {
    println("fail");
}
```

```stamon
// while每轮重新判断条件
def n = 0;
while n < 3 {
    n = n + 1;
}
println(n); // 3
```

```stamon
// continue跳过本轮剩余部分
def total = 0;

for value in {1, 2, 3} {
    if value == 2 { continue; }
    total = total + value;
}

println(total); // 4
```

```stamon
// break退出最内层循环
def found = 0;

for value in {1, 2, 3} {
    if value == 2 {
        found = value;
        break;
    }
}

println(found); // 2
```

```stamon
// panic终止不应继续执行的函数路径
func require_positive(value) {
    if value <= 0 { panic; }
    return value;
}
```

## 错误示例

```stamon
// 函数外使用return是静态错误
return 1;
```

```stamon
// 循环外使用break是静态错误
break;
```

```stamon
// 循环外使用continue是静态错误
continue;
```

```stamon
// 条件读取未初始化槽位会在运行时panic
def values = [1];
if values[0] { println("ready"); }
```

```stamon
// 恒假分支仍接受静态检查，读取未声明名称是静态错误
if false { println(missing); }
```
