// 平台与系统对象

import stddef;
import math;
import native;

stamon = class {

    func typeof(self, v) {
        // 返回值的类型名
        return native("typeof", v);
    }

    func version(self) {
        // 返回解释器版本号
        return native("version", null);
    }

}.new;

system = class {

    func throw(self, msg) {
        // 抛出异常，并退出虚拟机
        native("throw", msg);
    }

    func call(self, cmd) {
        // 执行系统命令，返回退出码
        return native("system", cmd);
    }

    func exit(self, code) {
        native("exit", int(code));
    }

}.new;
