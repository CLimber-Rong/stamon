# 模块与导入

## 规则

该文档多次提及`global`限定，该内容详见`names-and-scopes.md`。

### 模块与别名

* 模块是一种静态命名空间，不是实例对象
* 可通过模块路径访问模块成员。
* 模块体顶层语句构成初始化代码，在语义分析时第一次被导入的地方进行初始化。
* 嵌套模块形成父子命名空间。
* 诸如`module a,b {...}`和`module a=b`的模块别名绑定，不创建模块副本，也不会单独触发初始化,其只是用别名共用同一个模块。
* 声明模块时，不能使用`global.`模块名的前缀，只能在当前模块或全局下下声明子模块，否则报静态错误。
* 别名链中目标限定符及中间的限定符都是需要新建的别名。
* 被新建的别名会被建立在当前模块或全局下，不能使用`global`限定符。
* 别名链最右端的源模块限定符用于查找已存在的目标模块，可以使用`global`限定符指定查找方式。
* 在别名声明位置使用`global`限定符，或试图在当前模块以外创建别名，是静态错误。
* 多级别名从右向左建立；各层别名最终指向最右侧的目标模块。
* 全局和模块作用域中的模块声明会提升。
* `import`绑定不提升，只从导入语句之后生效。详见`declarations-and-hoisting.md`。

### 模块导入

* 模块只有首次被导入时会初始化。
* 同一程序内再次导入不会重复初始化。
* 因为被导入的模块只会初始化一次，所以模块之间循环导入是允许的。
* 所有子模块都隐式导入了父模块，因而一个子模块被导入时，要先导入其父模块，初始化顺序同理。
* 导入模块时，优先按照相对路径进行匹配，再按照全局绝对路径进行匹配。
* 模块导入的限定符可以使用`global`来指定导入的查找方式。
* 导入嵌套路径只绑定路径根名称，路径中的子模块名称不会单独进入当前作用域。
* 只导入父模块不会自动使其子模块可访问，访问子模块还须导入相应路径。
* 同文件中声明的模块也必须导入后才能访问；未导入的模块不能访问，也不会初始化。
* 顶层普通导入用于取得模块或文件声明；从实例对象导入成员是类体专用语义。
* 文件导入将被导入文件的顶层声明加入导入方作用域，不产生以文件名为名的绑定。
* 文件导入路径为相对路径。
* 文件导入的顶层初始化规则和模块导入一致。

## 正确示例

```stamon
// 首次导入模块时执行初始化，成员仍通过模块路径访问
module math {
    println("初始化math");
    func add(a, b) => a + b;
}

import math;
println(math.add(2, 3)); // 5
```

```stamon
// 嵌套模块的初始化顺序和多名称绑定的别名语义
module app.tools {
    println("初始化tools");
    def version = 1;
}
// app.tools、tools_alias与inner_alias指向同一模块
// 导入这些名称只会初始化目标一次。

module tools_alias = inner_alias = app.tools;
import app.tools;
import tools_alias;
import inner_alias;
import SharedAlias;

println(app.tools.version); // 1
println(tools_alias.version); // 1

module Shared, SharedAlias { def count = 2; }
// SharedAlias与Shared也指向同一模块。
println(SharedAlias.count); // 2
```

```stamon
// 文件导入共享顶层声明并且只执行一次
// lib.stm
println("初始化lib");
def base = 10;
func twice(value) => value * 2;
```

```stamon
// main.stm导入后直接使用lib.stm的顶层声明
import "lib.stm";
println(twice(base)); // 20
import "lib.stm";     // 不会再次初始化或重复引入声明
```

```stamon
// 类体从模块中的实例导入成员
module env {
    class Settings() {
        def timeout = 5;
        def retries = 1;
    }
    def settings = Settings.new();
}

class Client() {
    from env.settings import timeout, retries;
    func total() => self.timeout + self.retries;
}

println(Client.new().total()); // 6
```

```stamon
// 别名在当前位置创建，最终目标从全局查找
module shared {
    def value = 1;
}

module localAlias = global.shared;
module firstAlias = secondAlias = global.shared;
```

## 错误示例

```stamon
// 只导入父模块不能访问未导入的子模块
module app.tools {
    def version = 1;
}

import app;
println(app.tools.version); // 静态错误：子模块尚未导入
```

```stamon
// 导入路径只绑定根名称，不会建立独立的子模块名称
module app.tools {
    def version = 1;
}

import app.tools;
println(tools.version); // 静态错误：tools不是当前作用域中的名称
```

```stamon
// 模块是命名空间，不能作为实例对象导入到类体
module env { def value = 1; }

class Client() {
    import env;
}
```

```stamon
// 模块声明和别名绑定的目标限定符不能有global前缀
module a {}
module global.b = a;
module global.c {}
```