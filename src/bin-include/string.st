// 字符串工具库

import stddef;
import native;

func str(s) {
    return native("str", s);
}

func chr(code) {
    return native("chr", code);
}

func ord(c) {
    return native("ord", c);
}

func substr(s, start, end) {
    return native("substr", {s, start, end});
}

func find(s, pattern) {
    return native("find", {s, pattern});
}

func split(s, sep) {
    return native("split", {s, sep});
}

func join(parts, sep) {
    return native("join", {parts, sep});
}
