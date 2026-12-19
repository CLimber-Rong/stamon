# 相等与真值

## 规则

### 真值

* `false`、`unit`和数值上的`0`逻辑上为假。
* 数值上的`0`包括所有数学意义上等于零的整数与浮点数。
* 除上述值以外，其他普通值逻辑上都为真，包括`true`、非零数值、空字符串、空列表、对象、函数和模块。
* `uninitialized`不能参与真值判断，将其用于条件或逻辑判断会直接`panic`。详见`values-and-types.md`。
* 真值规则用于条件判断、逻辑非、逻辑运算的短路判断、逻辑运算短路相关的确定性赋值分析，以及错误对象协议中`@is_error()`结果的判定。逻辑运算的求值规则见`operators.md`，错误传播规则见`error-handling.md`。

### 相等与不等

* 整数与浮点数按数学值比较，包括整数与浮点数之间的混合比较（整数需要先进行类型提升），例如`1`与`1.0`相等。
* 字符串按内容比较。
* 布尔值按真假比较。
* `unit`只与`unit`相等。
* 列表和对象按引用比较，只有引用同一个列表或对象实例时才相等，内容相同但分别建立的值不相等。
* 函数和模块按引用比较，被比较两者只有指向同一个函数或模块时才相等。
* `!=`的结果始终是对应`==`结果的逻辑取反。

### 大小比较

* 整数和浮点数按数学值比较，混合数值比较同样适用。
* 字符串按Unicode码点字典序比较：从左到右逐码点比较，若一方是另一方的前缀，则较短字符串较小。
* 布尔值、`unit`、列表、对象、函数和模块不支持大小比较，对这些值使用大小比较会产生运行时错误。

## 正确示例

```stamon
// 只有false、unit和数值零为假
println(!false); // true
println(!unit); // true
println(!0); // true
println(!0.0); // true
println(!""); // false
println(!{}); // false
```

```stamon
// 数值和字符串按值比较，列表和对象按引用比较
println(1 == 1.0); // true
println("ab" == "a" + "b"); // true
println(unit == unit); // true

def first = {1, 2};
def alias = first;
def sameContents = {1, 2};
println(first == alias); // true
println(first == sameContents); // false
```

```stamon
// 对象和函数只与相同引用相等
class Box(def value) {}

def box = Box.new(1);
def alias = box;
println(box == alias); // true
println(box == Box.new(1)); // false

func first() => 1;
func second() => 1;
println(first == first); // true
println(first == second); // false
```

```stamon
// 数值与字符串支持按规则进行大小比较
println(2 < 2.5); // true
println("abc" < "abd"); // true
println("Z" < "a"); // true
println("a" < "ab"); // true
```

## 错误示例

```stamon
// uninitialized不能参与条件判断
def values = [1];
if values[0] { println("ready"); }
```

```stamon
// 布尔值不支持大小比较
println(true < false);
```

```stamon
// 列表不支持大小比较
println({1, 2} < {3, 4});
```
