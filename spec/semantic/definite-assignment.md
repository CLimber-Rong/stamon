# 确定性赋值

## 规则

### 读取与赋值

* 变量必须在读取前确定赋值，否则会报告错误。
* 把变量作为表达式、成员访问对象、下标对象或下标表达式，以及作为`?`的检查对象，都会读取该变量。
* `def value;`只声明变量，不代表变量已赋值，在后续赋值前读取它是静态错误。
* 声明初始化和赋值都先检查右值，再将目标变量记为已赋值。赋值表达式的结果是写入的值。
* 复合赋值先读取再写入，左侧必须已确定赋值。短路运算中可能不执行的右侧赋值不计入后续状态。
* 未赋值变量在同一作用域内不能重复声明；普通块建立子作用域，详见`names-and-scopes.md`。
* 可能会因短路而不对变量进行赋值的表达式（例如`a||(b=1)`）不能被信任为确定对该变量赋值的表达式。

### 分支与循环

* 只有执行了确定对该变量赋值的语句之后，该变量才可以被使用。
* 一个变量在执行一个`if`语句后，是可能被确定赋值的，故可以用递归式描述来讨论什么样的`if`语句是确定对该变量赋值的：1、如果一个`if`语句有`else`块来覆盖所有情况，且`if`、`else`（和可能存在的`elif`）各自的条件代码块都确定对变量赋值，则该`if`语句确定对变量赋值。2、若一个条件代码块存在顶层`panic`、顶层`return`（必须是顶层以确保一定会被执行到）、确定对该变量赋值的语句（诸如赋值表达式，包括确定对该变量赋值的`if`语句），则该条件代码块确定对变量赋值。3、特别的，若在条件代码块之前确定会执行的条件表达式（例如`else`代码块之前的`elif`）确定会对变量进行赋值，则该条件代码块也是确定对该变量赋值的。
* 不做代码不可达分析，即使条件恒假，分支里的读取仍须确定赋值。
* 循环体按循环前的赋值状态检查。
* 循环体内的赋值不计入循环后的状态，因为循环可能一次也不执行。
* `break`和`continue`不改变这一规则。
* `for`循环变量在每次循环体执行时已赋值，只在循环体作用域内可见，详见`iteration.md`。

### 错误传播与函数

* `?`发现错误对象时立即离开当前帧，该错误路径上的后续语句不执行，也不影响正常路径上的赋值状态。正常透传路径继续参与分析。详见`error-handling.md`。
* 函数中读取全局或模块变量不做确定性赋值检查。
* 顶层和模块初始化仍按执行顺序检查变量。
* 导入绑定从`import`语句之后可见，并从该处起视为已赋值，详见`modules-and-imports.md`。

### 类成员

* 类初始化正常到达末尾或执行任一`return;`时，所有成员变量都必须确定赋值。
* 类初始化参数进入类体时已赋值。
* 类初始化提前`return;`时，之后才声明的成员变量仍视为未赋值。
* `init`块中的成员赋值在块后仍有效
* `init`块中的`return;`也要求所有成员已赋值。
* 方法访问成员不做确定性赋值检查。详见`classes-and-init.md`。

## 正确示例

```stamon
// 两个分支都给变量赋值后才能读取
func choose(flag) {
    def value;
    if flag { value = 1; } else { value = 2; }
    return value;
}

println(choose(true)); // 1
```

```stamon
// 赋值表达式返回写入值
def first;
def second = (first = 3);
println(first + second); // 6
```

```stamon
// 循环前初始化使循环后的读取合法
def total = unit;

for value in {1, 2, 3} {
    total = value;
}

println(total); // 3
```

```stamon
// ?的错误路径退出函数，正常路径继续赋值
func prepare(value) {
    def result;
    value?;
    result = 5;
    return result;
}
```

```stamon
// 每条类初始化出口上的成员都已赋值
class Range(def start) {
    def end;
    if start < 0 { end = 0; } else { end = start; }
}

println(Range.new(4).end); // 4
```

```stamon
// 函数内全局变量读取不参与确定性赋值检查
def value;
func read() => value;

value = 7;
println(read()); // 7
```

## 错误示例

```stamon
// 没有else时仍有未赋值的正常路径
func choose(flag) {
    def value;
    if flag { value = 1; }
    return value;
}
```

```stamon
// 复合赋值先读取，未赋值变量不能直接递增
def count;
count += 1;
```

```stamon
// 循环体赋值不能保证循环后的变量已赋值
def result;
for value in {1, 2} { result = value; }
println(result);
```

```stamon
// 恒假分支也检查未赋值读取
def value;
if false { println(value); }
```

```stamon
// 类初始化的提前return路径也必须给所有成员赋值
class Box(def width) {
    def height;
    if width > 0 { height = width; } else { return; }
}
```

```stamon
// 提前return后声明的成员在该出口上仍未赋值
class Config(def ready) {
    if ready { return; }
    def value = 1;
}
```
