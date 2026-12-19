# 声明与提升

## 规则

### 可见时机

* 普通变量在声明后才可见，声明前读取该名称是静态错误（变量的赋值状态另按`definite-assignment.md`检查）。
* `import`绑定从导入语句之后才可见，不会提升；文件导入带入的顶层声明也从导入之后可见。详见`modules-and-imports.md`。
* 局部函数和局部类从声明后可见，不会提升。
* 嵌套函数不能访问外层的局部绑定。
* 函数自己的名称在其函数体内可见，可用于自递归。

### 提升

* 全局和模块作用域中的函数、类、模块声明会提升，在进入相应作用域时可见。
* 类体顶层的方法和成员类会提升。
* 类体成员变量按声明顺序可见。
* 被提升的函数和类的初始化也要提前，在刚进入其作用域时就要提前进行初始化，以确保其被外部调用时已经进行了初始化。
* 模块别名声明会提升，可引用后面声明的模块。

### 声明约束

* 使用`func name ...`和`class name ...`定义的函数名与类名不可重新赋值。
* 用变量再次声明相同名称也属于同作用域重复声明，是静态错误。
* 同一作用域内重复声明同名名称是静态错误。

## 正确示例

```stamon
// 全局函数提升后可在声明前调用
show();

func show() {
    println("ready");
    return;
}
```

```stamon
// 全局函数可相互调用
func is_even(n) {
    if n == 0 { return true; }
    return is_odd(n - 1);
}

func is_odd(n) {
    if n == 0 { return false; }
    return is_even(n - 1);
}

println(is_even(4)); // true
```

```stamon
// 类体顶层方法提升后可调用后声明的方法
class Greeter(def name) {
    func greeting() => self.salutation();
    func salutation() => "Hello " + self.name;
}

println(Greeter.new("Mina").greeting()); // Hello Mina
```

```stamon
// 模块与别名声明提升，import可先于声明
import public;

module public = internal;
module internal {
    def value = 7;
}

println(public.value); // 7
```

```stamon
// 局部函数声明后可调用
func run() {
    func helper() { return 5; }
    return helper();
}

println(run()); // 5
```

## 错误示例

```stamon
// 局部函数不会提升，声明前调用是静态错误
func run() {
    helper();
    func helper() { return; }
    return;
}
```

```stamon
// 成员变量按声明顺序可见，声明前读取是静态错误
class Settings() {
    def copied = value;
    def value = 5;
}
```

```stamon
// 变量声明前不能读取名称
println(value);
def value = 5;
```

```stamon
// 提升的函数名不可重新赋值
func run() { return; }
run = 1;
```

```stamon
// 同一作用域不能用变量重复声明函数名
func run() { return; }
def run = 1;
```
