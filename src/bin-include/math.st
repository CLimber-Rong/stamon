// 数学与序列工具库

import stddef;
import native;

func abs(n) {
    if n < 0: return -n;
    return n;
}

func all(list) {
    for i in list {
        if !i: return false;
    }
    return true;
}

func any(list) {
    for i in list {
        if i: return true;
    }
    return false;
}

func sum(list) {
    def total = 0;
    for i in list: total += i;
    return total;
}

func range(n) {
    def list = [n];
    def i = 0;
    while i < n {
        list[i] = i;
        i += 1;
    }
    return list;
}

func range_ab(a, b) {
    def list = [b - a + 1];
    def i = a;
    while i <= b {
        list[i - a] = i;
        i += 1;
    }
    return list;
}

func reversed(list) {
    def result = [len(list)];
    def i = 0;
    for item in list {
        result[len(list) - 1 - i] = item;
        i += 1;
    }
    return result;
}

func int(s) {
    return native("int", s);
}

func float(v) {
    return native("float", v);
}

func bool(v) {
    return native("bool", v);
}

func len(n) {
    return native("len", n);
}
