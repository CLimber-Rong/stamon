# 类与初始化

## 规则

### 类与实例构造

* 使用类定义（例如`class C(...) {...}`）声明的标识符不可被重新赋值。
* 类体本质上是该类的初始化函数。
* 使用诸如`C.new(参数)`的方式创建实例时，会先对实例对象进行初始化，若初始化成功则返回新实例，失败则返回错误对象。
* 常规的实例构造方法是`C.new(args...)`（其中`C`是类，`args...`是初始化参数）。若初始化时不需要传递参数，可简写为`C.new`（当然，`C.new()`仍然是被允许的）。
* `.new` 后紧跟的 `(args...)` 一律是初始化参数。若构造后还要调用该实例，则必须写成`C.new()(call_args...)`。
* 所有类的实例构造语法设计都是一致的。

### 成员与声明

* 在类体顶层使用`def name`、`func name ...`、`class name ...`即可定义成员变量、方法、成员类。
* 注意，`def name = func ...`这种使用匿名函数进行赋值的不是方法，使用匿名类赋值的也不是成员类。
* 只有方法和成员类会进行声明提升。
* 初始化参数中，带`def` 的参数会在初始化开始时被保存为同名成员
* 不带 `def` 的参数只会在初始化时保存在类体的作用域下（可访问类体作用域的子作用域，例如`init {}`下也是可见的）。
* 按顺序执行类体的语句，并逐步进行定义和赋值。

### 成员表与成员访问

* 实例应使用成员表的形式（不做具体数据结构的约束）来存储并管理成员。
* 成员表在运行时需要分别记录成员是否被定义（一个标志）、是否被赋值（及被赋予的值）。
* 若访问一个未被定义的成员，则报错“访问不存在的成员”。
* 若访问一个只被定义，未被赋值过的成员，则报错“访问未初始化的成员”。
* 可以通过类体作用域来裸名访问成员，方法内必须使用`self.x`或`.x`来访问成员。
* 实例成员经实例访问。特别的，可以直接用类本身来访问非实例的成员类（例如有`class C { class Inner }`，则`C.Inner`是合法可用的）。
* 通过类访问实例成员是运行时错误。成员类也可经实例访问非实例的成员类。
* 使用`def`定义的普通成员可被外部代码访问并修改。
* 运行时需检查给对象成员进行赋值的操作，若该操作对方法或成员类进行赋值，则需要报错。

### 类体导入

* 使用`import`/`from`从其他对象中导入成员，从而实现鸭子类型+组合的效果。
* 使用诸如`import a.b.c;`的形式导入一个实例对象作为成员（此时`c`会被导入为同名成员）。
* 使用`from a import b,c,...;`的形式从实例对象`a`中批量导入成员（此时的`b,c,...`会被导入为同名成员）。
* 被导入的成员可以裸名访问，不需要使用限定符访问。
* 模块作为类似命名空间的存在，不是实例对象，不能被导入，只有模块内部的对象能被导入。
* 不能使用`from 模块名 import ...`，`from`的目标必须是一个实例对象，只能使用诸如`import 模块名.对象`的方式去导入对象。

### `self`

* 初始化时可以使用`self`。
* `self` 是关键字，用于表示容器（即当前所处的实例对象）。
* `self`会被保存在类体作用域中，可访问类体作用域的子作用域也能访问到`self`。
* 方法需携带其容器（这样方法作为值在经过一系列传递后，直接调用该方法也能获取到对应容器），在方法被调用时，容器对象会以`self`的形式注入到方法作用域中。
* `.member`本质上是`self.member` 的语法糖。
* `self`不可赋值。
* 匿名函数、嵌套函数不是方法，无法访问`self`。

### 作用域与初始化控制

* 在非顶层作用域声明的标识符不会作为成员。诸如`init {...}`的作用就是单独设立一个子作用域，防止命名污染。
* 方法、成员类无法直接访问类体作用域。
* 只允许使用`return;`提前退出初始化。
* 不要求类体的所有分支都必须包含`return`语句或`panic`语句，执行到代码末尾时会自然退出并返回建立好的实例对象。
* 运行时检查实参和形参是否一一对应。
* `init` 里给成员赋的值对后续有效。
* 在类体正常执行完毕或提前返回的分支中，需要对所有变量进行确定性赋值分析。
* 方法在访问成员时不需要对成员进行确定性赋值分析。详见`definite-assignment.md`。

### 错误处理

* 在初始化时若使用`?`检测到了异常对象，则需立即返回该错误对象，此时`.new(...)` 的结果就是错误对象本身。
* 调用方可写 `C.new(...)?` 继续传播；`?` 错误路径不要求成员已赋值。详见`error-handling.md`。

## 正确示例

```stamon
// 基础示例
class Point(def x, def y) {
    def sum = x + y;                 // 类体可以裸名访问成员
    func moved(dx, dy) => Point.new(self.x + dx, self.y + dy);
    func total() => .x + .y;         // .x是self.x的语法糖
}

def p = Point.new(1, 2);
println(p.sum);              // 3

p.x = 9;                             // 普通def成员可外部赋值
println(p.moved(1, 1).x);    // 10
```

```stamon
// init 作用域、多个 init、提前 return;
class User(def name, tag) {
    init {
        def t = tag + "!";           // t是init的局部，不泄漏到类体
        println(t);
    }
    init: println(name);     // 单语句形式，按出现顺序执行
    func label() => .name;           // 不带def的tag不是成员，方法里不可见
}

User.new("amy", "vip");              // 依次输出vip!和amy

class Limit(def x) {
    def y = x * 2;
    if x < 0 { y = 0; return; }      // 提前结束初始化，返回实例
}

println(Limit.new(-1).y);    // 0
```

```stamon
// 方法、匿名函数成员、成员类
class Counter(def n) {
    class Step { def size = 1; }
    def bump = func(k) => k + 1;     // 成员变量，不是方法，看不到self和成员
    func inc() => .n = .n + 1;       // 方法内必须self.或.。赋值表达式的值是写入值
    func twice() => .inc() + self.inc();  // 调用其他方法须self.m()或.m()
}

def c = Counter.new(0);

println(c.inc());                 // 1
println(c.bump(4));               // 5
println(Counter.Step.new().size); // 输出1，C.member只暴露成员类
```

```stamon
// 类体导入：从模块里的实例对象导入成员，实现鸭子类型+组合
module env {
    class Settings() {
        def timeout = 5;
        def retries = 1;
    }
}

class Client() {
    def cfg = Settings.new();
    from cfg import timeout, retries;   // 从实例对象cfg批量导入成员
    func show() => println(self.timeout + self.retries + self.cfg.timeout);
}

Client.new().show();    // 11
```

```stamon
// 类体导入：从普通实例对象导入成员，成员是值拷贝
class Box(def size) {
    def label = "box";
}

def box = Box.new(3);

class Wrapper() {
    import box;              // box成为同名成员
    from box import size;    // size成为同名成员
    func show() => println(self.size, self.box.label);
}

def w = Wrapper.new();
box.size = 9;                // 之后修改box不影响已导入的成员
w.show();                    // 3 box
```

```stamon
// 匿名类、?的帧归属
def o = class(def v) { def x = v; }.new(7);
println(o.x);                // 输出7

class Err(def msg) { func @is_error() => true; }

class Config(def raw) {
    def value = raw?;        // 出错时，整个初始化函数返回该错误对象
    func get() => self.value;
}

def bad = Config.new(Err.new("坏"));
println(bad.@is_error());    // 输出true，.new的结果就是错误对象

func open(raw) => Config.new(raw)?;  // 调用方用?继续传播
println(open(5).get());      // 5
```

## 错误示例

```stamon
class Bad(def x) {
    return x;                        // 类体禁止return表达式
}

class BadBox(def w) {
    def h;
    if w > 0 { h = 1; }              // w<=0时h未确定赋值
}

class P(def x) {
    func get() => x;                 // 方法内必须self.x或.x
    def f = func() => self.x;        // 匿名函数看不到self
    func reset() { self = 1; return; }  // self不可赋值
}
```