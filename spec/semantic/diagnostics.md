# 诊断与退出码

## 规则

### 诊断内容与位置

* 诊断由三行组成。首行为`file:line:col: <kind>: <message>`。
* 第二行为`<行号> | <出错行源码>`，只显示出错所在行，不附带上下文。
* 第三行在与源码对应的位置标出`^`。
* 行号和列号从1开始，列按字符计；文件名原样采用命令行传入的路径。
* `panic;`的类别为`panic`，首行显示`panic:`；解析、静态、运行时及顶层`?`错误的类别为`error`，首行显示`error:`。
* `panic;`的定位指向`panic`关键字。具体错误消息文案由实现决定；诊断类别、位置和格式按本规范处理。

### 输出与退出码

* 所有诊断输出到stderr，正常程序输出到stdout。若提供颜色，重定向输出时关闭颜色。
* 退出码0表示正常结束；退出码1表示运行时错误、`panic;`或全局/模块顶层未处理的`?`错误；退出码2表示解析错误或静态错误。
* 解析错误和静态错误在运行前报告，因此程序语句尚未执行。运行时错误、`panic;`与顶层`?`错误在运行期间报告，并终止程序。

### 错误类别

* 运行时错误包括除零、取模零、下标越界或类型不符、调用不可调用的值、访问不存在的成员、给不可变成员赋值以及`native`首参数不是字符串等。运行时错误不是错误对象，不能用`?`处理。
* 全局或模块初始化顶层的`?`发现错误对象时，VM调用一次`@error()`获取消息；若该成员缺失或不可调用，则回退为对象的显示值。详见`error-handling.md`。
* `panic;`不可捕获，执行到它立即终止程序，类别为`panic`，退出码1。它用于表示程序不应到达的路径；详见`control-flow.md`。

## 报错信息示例

假定文件为`demo.stm`，文案仅作示意：

```stamon
// 未确定赋值在运行前报告静态诊断
def value;
println(value);


demo.stm:3:9: error: variable 'value' is not definitely assigned
3 | println(value);
  |         ^
```

```stamon
// 运行时除零报告error类别并以退出码1结束
def divisor = 0;
println(10 / divisor);


demo.stm:3:12: error: division by zero
3 | println(10 / divisor);
  |            ^
```

```stamon
// panic;使用panic类别并标记关键字位置
func fail() {
    panic;
}

fail();


demo.stm:3:5: panic: panic reached
3 |     panic;
  |     ^
```

## 退出码示例

```stamon
// 下标越界是运行时错误，退出码为1
def values = {1, 2};
println(values[5]);
```

```stamon
// 调用非函数值是运行时错误，退出码为1
def value = 3;
value();
```

```stamon
// 访问不存在的成员是运行时错误，退出码为1
class Point() {}
def point = Point.new();
println(point.missing);
```

```stamon
// 顶层?错误由VM输出并以退出码1终止
class Err {
    func @is_error() => true;
    func @error() => "配置无效";
}

def result = Err.new()?;
```
