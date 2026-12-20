# 迭代

## 规则

### 遍历对象与求值顺序

* `for`循环用来遍历实现迭代协议的对象。
* 列表实现了迭代协议。
* 每个迭代表达式在循环开始前求值一次。
* 循环体中对迭代对象的修改不会触发迭代表达式的重新求值。
* 多个迭代表达式按源码顺序求值，并按顺序遍历对应对象。

### 循环变量

* 每轮迭代都会在循环体作用于下建立循环变量。
* 考虑到作用域的查找机制，循环变量会遮蔽循环体中同名的外层变量。详见`names-and-scopes.md`。
* 对循环变量赋值只影响本轮绑定，不会改变下一轮的值。

### 迭代协议

* `for`循环会对迭代表达式进行求值以获得目标迭代对象，并调用目标迭代对象的`@iter()`以获得迭代器对象，接着使用迭代器对象进行迭代。
* 每轮迭代结束后，调用当前迭代器对象的`@next()`取得下一个值。
* 迭代器的`@next()`返回值按`error-handling.md`被判定为错误对象即代表该迭代器已完成所有迭代，该错误对象仅作为迭代结束的信号，不是真正需要处理的错误。
* 非错误的`@next()`返回值会正常参与迭代循环，其值会赋值给循环变量，并交给循环体处理。
* 开发者可以按要求设计一个具有`@iter()`和`@next()`的对象，并将其进行迭代循环。
* 列表内置了迭代协议的所需要的`@iter()`和`@next()`，不依赖标准库。
* 字符串暂不支持直接迭代。
* 若目标迭代对象缺少协议所需要的成员（或成员不可调用），则报告运行时错误，详见`diagnostics.md`。

### 修改与循环控制

* 列表按循环开始时的值进行遍历，循环期间修改列表不会改变本轮遍历序列。
* 使用`break;`即可立即退出`for`循环。
* 使用`continue`即可立即结束本轮迭代并开始下一轮迭代。
* 迭代协议没有清理部分，因而不存在迭代器清理协议。

### 静态分析

* 循环体内对变量的赋值不影响变量的赋值确定性，详见`definite-assignment.md`。
* 循环体内的`return`不满足函数的返回值分析要求，详见`return-analysis.md`。

## 正确示例

由于迭代的示例代码需要输出多行文本，所以用逗号隔开各行文本

```stamon
// 列表按顺序遍历，每轮重新绑定循环变量
for value in {10, 20, 30} {
    println(value);
}   // 10,20,30
```

```stamon
// 多个迭代表达式只求值一次，并按顺序遍历
func make_values() {
    println("make");
    return {1, 2};
}

for value in make_values(), {3, 4} {
    println(value);
}   // 1,2,3,4
```

```stamon
// 修改当前循环变量不会改变下一轮绑定
for i in {1, 2} {
    println(i);
    i = 100;
}   // 1,2
```

```stamon
// 循环变量遮蔽同名外层变量，离开循环后外层绑定恢复
def i = 99;
for i in {1, 2} {
    println(i);
}   // 1,2
println(i); // 99
```

```stamon
// 列表遍历使用循环开始时的快照
def values = {1, 2, 3};

for value in values {
    println(value);
    values[0] = 9;
}   // 1,2,3

println(values[0]); // 9
```

```stamon
// 用户迭代器用错误对象表示正常结束
class Done {
    func @is_error() => true;
}

class Range(def limit) {
    def current = 0;

    func @iter() => self;
    func @next() {
        if self.current >= self.limit { return Done.new(); }
        self.current = self.current + 1;
        return self.current - 1;
    }
}

for value in Range.new(3) {
    println(value);
}   // 0,1,2
```

```stamon
// break退出循环，continue直接请求同一迭代器的下一项
for value in {1, 2, 3, 4} {
    if value == 2 { continue; }
    if value == 4 { break; }
    println(value);
}   // 1,3
```

## 错误示例

```stamon
// 字符串暂不支持迭代，运行时错误
for character in "abc" {
    println(character);
}
```

```stamon
// 没有迭代协议的对象不能遍历，运行时错误
class Point(def x, def y) {}

for point in Point.new(1, 2) {
    println(point);
}
```

```stamon
// 循环变量只在循环体内可见，循环后读取是静态错误
for i in {1} {
    println(i);
}

println(i);
```
