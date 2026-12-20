# 函数

## 规则

### 调用与参数

* 调用函数并传递参数时，会从左到右依次求值参数的表达式，并对应到形参。
* 实参与形参数量不一致是运行时错误。
* 参数是函数作用域中的局部变量，可以被重新赋值。
* 不能在函数作用域下再次声明其参数名，详见`names-and-scopes.md`。
* 函数是值，可以进行赋值、传递等操作。
* 调用非函数值是运行时错误。
* 每次函数调用都有独立的函数帧。
* `?`在该函数中发现错误对象时，只让当前帧返回该对象，详见`execution-model.md`与`error-handling.md`。
* 匿名函数内的`?`也只退出匿名函数自己的帧，详见`execution-model.md`与`error-handling.md`。

### 匿名函数与闭包

* 匿名函数也是值，与具名函数一样有独立作用域并接受实参。
* 匿名函数不是闭包，其无法访问外层作用域，因而需要的数据须通过参数传入，详见`names-and-scopes.md`。
* 赋给对象成员的匿名函数仍是普通函数值，不会因此成为方法，因而该匿名函数仍然无法直接访问`self`及其成员，详见`classes-and-init.md`。

### 方法与绑定

* 在类体顶层使用`func name ...`定义的函数是方法。
* 方法可以访问`self`及其成员。
* 方法需使用`self.member`或`.member`来访问成员。
* 方法会携带其对应的实例，即容器。
* 方法在被调用时会将其携带的容器作为`self`。
* 方法作为值，也可以被保存、传递，并在经过一系列传递操作后仍然可调用。

### 返回

* 在函数中使用`return;`即可返回`unit`。
* 在函数中使用`return expression;`求值表达式`expression`并返回。
* 同一函数可以混用以上两种形式。
* 函数及匿名函数的每条正常路径都必须返回或以`panic`终止，具体规则见`return-analysis.md`。

## 正确示例

```stamon
// 函数参数按位置接收，return表达式返回计算结果
func add(left, right) {
    return left + right;
}

println(add(2, 3)); // 5
```

```stamon
// 函数值可以赋给变量、传入函数并调用
func apply(operation, value) => operation(value);
func keep(operation) { return operation; }
def increment = func(n) => n + 1;

def saved = keep(increment);
println(apply(saved, 4)); // 5
```

```stamon
// 匿名函数所需的外层数据通过参数传入
func outer(value) {
    func inner(input) { return input + 1; }
    return inner(value);
}

println(outer(4)); // 5
```

```stamon
// 经实例读取的方法保存后仍绑定原实例
class Counter(def count) {
    func increment() {
        self.count = self.count + 1;
        return self.count;
    }
}

def counter = Counter.new(0);
def next = counter.increment;
println(next()); // 1
```

```stamon
// 匿名函数内的?只退出匿名函数帧
class Err {
    func @is_error() => true;
}

func run(value) {
    def transform = func(input) {
        def checked = input?;
        return checked + 1;
    };
    return transform(value)?;
}

println(run(2)); // 3
def failed = run(Err.new());
println(failed.@is_error()); // true
```

## 错误示例

```stamon
// 嵌套函数看不到外层参数和局部变量
func outer(input) {
    def saved = input;
    func inner() { return saved; }
    return inner();
}
```

```stamon
// 方法内不能裸名访问实例成员
class Counter(def count) {
    func current() => count;
}
```

```stamon
// 赋给成员变量的匿名函数不是方法，不能使用self
class Counter(def count) {
    def current = func() => self.count;
}
```

```stamon
// 参数与局部变量属于同一作用域，不能重复声明
func double(value) {
    def value = 2;
    return value;
}
```

```stamon
// 调用非函数值是运行时错误
def value = 3;
value();
```

```stamon
// 实参与形参数量不一致是运行时错误
func add(left, right) => left + right;
add(1);
```
