// Stamon PEG 文法（peggy 5.x）

{
  function foldBinary(first, rest) {
    return rest.reduce(
      (left, item) => ({
        type: 'Binary',
        op: item.op,
        left,
        right: item.right,
      }),
      first
    );
  }

  function applyPostfix(object, postfix) {
    switch (postfix.type) {
      case 'MemberAccess':
        return { type: 'MemberAccess', object, name: postfix.name };
      case 'IndexAccess':
        return { type: 'IndexAccess', object, index: postfix.index };
      case 'ExceptionCheck':
        return { type: 'ExceptionCheck', target: object };
      case 'Call':
        return { type: 'Call', callee: object, args: postfix.args };
      case 'New':
        return { type: 'New', object, args: postfix.args };
      default:
        throw new Error('unknown postfix type: ' + postfix.type);
    }
  }

  function chainPostfix(base, postfixes) {
    return postfixes.reduce(applyPostfix, base);
  }
}

// (* 语法层 *)
program = _ stmts:statement* _ EOF {
  return { type: 'Program', body: stmts };
}

statement = import_stmt / module_stmt / block_stmt

block_stmt = class_decl
           / func_decl
           / var_decl
           / if_stmt
           / while_stmt
           / for_stmt
           / break_stmt
           / continue_stmt
           / panic_stmt
           / return_stmt
           / empty_stmt
           / _ e:expression _ ";" _ {
               return { type: 'ExprStmt', expression: e };
             }

// (* 导入语句 *)
import_stmt = _ "import" IDEN_BOUNDARY _
  source:(
    s:STRING { return { type: 'StringLiteral', raw: s }; }
    / qualified_iden
  ) _ ";" _ {
  return { type: 'Import', source };
}

// (* 模块语句 *)
module_stmt = module_decl / module_expr

module_decl = _ "module" IDEN_BOUNDARY _
  first:qualified_iden
  rest:( _ "," _ item:qualified_iden { return item; } )*
  _ body:module_body _ {
  return { type: 'ModuleDecl', names: [first, ...rest], body };
}

module_expr = _ "module" IDEN_BOUNDARY _ target:qualified_iden _
  "=" _ first:qualified_iden
  rest:( _ "=" _ item:qualified_iden { return item; } )*
  _ ";" _ {
  return { type: 'ModuleExpr', target, sources: [first, ...rest] };
}

module_body = _ "{" _ stmts:statement* _ "}" _ {
  return { type: 'ModuleBody', body: stmts };
}

// (* 类定义语句 *)
class_decl = _ "class" IDEN_BOUNDARY _ name:IDEN _ body:class_body _ {
  return { type: 'ClassDecl', name, body };
}

class_body = _ params:(
    "(" _ p:class_init_param_list? _ ")" _ {
      return p === null ? [] : p;
    }
  )? body:(
    "{" _ stmts:class_body_stmt* _ "}" _ {
      return { type: 'ClassBlock', body: stmts };
    }
    / ":" _ stmt:class_body_stmt _ {
      return { type: 'ClassSingle', stmt };
    }
  ) {
  return {
    type: 'ClassBody',
    params: params === null ? [] : params,
    body,
  };
}

// (* 类对象初始化参数 *)
class_init_param_list = _ first:class_init_param_item
  rest:( _ "," _ item:class_init_param_item { return item; } )* _ {
  return [first, ...rest];
}

class_init_param_item = _ hasDef:("def" IDEN_BOUNDARY)? _ name:IDEN _ {
  return { type: 'ClassInitParam', name, isDef: hasDef !== null };
}

// (* 类体语句 *)
class_body_stmt = class_import_stmt
                / block_stmt
                / _ "init" IDEN_BOUNDARY _ body:block _ {
                    return { type: 'InitBlock', body };
                  }

// (* 导入指定对象为成员 *)
class_import_stmt = class_import_single
                  / class_import_multiple

class_import_single = _ "import" IDEN_BOUNDARY _
  module:qualified_iden _ ";" _ {
  return { type: 'ClassImportSingle', module };
}

class_import_multiple = _ "from" IDEN_BOUNDARY _
  module:qualified_iden _ "import" IDEN_BOUNDARY _
  names:identifier_list _ ";" _ {
  return { type: 'ClassImportMultiple', module, names };
}

// (* 变量定义语句 *)
var_decl = _ "def" IDEN_BOUNDARY _ first:var_item
  rest:( _ "," _ item:var_item { return item; } )* _ ";" _ {
  return { type: 'VarDecl', items: [first, ...rest] };
}

var_item = _ name:IDEN _
  init:( "=" _ value:expression { return value; } )? _ {
  return { type: 'VarItem', name, init: init === null ? null : init };
}

// (* 函数定义语句 *)
func_decl = _ "func" IDEN_BOUNDARY _ name:IDEN _
  body:(
    func_block_body
    / e:func_expr_body _ ";" _ { return e; }
  ) _ {
  return { type: 'FuncDecl', name, body };
}

func_block_body = _ params:(
    "(" _ p:identifier_list? _ ")" _ {
      return p === null ? [] : p;
    }
  )? body:block _ {
  return {
    type: 'FuncBlockBody',
    params: params === null ? [] : params,
    body,
  };
}

func_expr_body = _ params:(
    "(" _ p:identifier_list? _ ")" _ {
      return p === null ? [] : p;
    }
  )? "=>" _ e:expression _ {
  return {
    type: 'FuncExprBody',
    params: params === null ? [] : params,
    expression: e,
  };
}

// (* 代码块 *)
block = multi_stmt_block
      / single_stmt_block

multi_stmt_block = _ "{" _ stmts:block_stmt* _ "}" _ {
  return { type: 'MultiStmtBlock', body: stmts };
}

single_stmt_block = _ ":" _ stmt:block_stmt _ {
  return { type: 'SingleStmtBlock', stmt };
}

// (* 判断语句，采用就近匹配原则 *)
if_stmt = _ "if" IDEN_BOUNDARY _ cond:expression _
  consequent:block
  elifs:(
    _ "elif" IDEN_BOUNDARY _ c:expression _ b:block {
      return { condition: c, block: b };
    }
  )*
  alternate:(
    _ "else" IDEN_BOUNDARY _ b:block { return b; }
  )? _ {
  return {
    type: 'IfStmt',
    condition: cond,
    consequent,
    elifs,
    alternate: alternate === null ? null : alternate,
  };
}

// (* 条件循环语句 *)
while_stmt = _ "while" IDEN_BOUNDARY _ cond:expression _ body:block _ {
  return { type: 'WhileStmt', condition: cond, body };
}

// (* 迭代循环语句 *)
for_stmt = _ "for" IDEN_BOUNDARY _ name:IDEN _ "in" IDEN_BOUNDARY _
  items:expression_list _ body:block _ {
  return { type: 'ForStmt', name, items, body };
}

// (* 退出循环语句 *)
break_stmt = _ "break" IDEN_BOUNDARY _ ";" _ {
  return { type: 'BreakStmt' };
}

// (* 继续循环语句 *)
continue_stmt = _ "continue" IDEN_BOUNDARY _ ";" _ {
  return { type: 'ContinueStmt' };
}

// (* 原地崩溃语句 *)
panic_stmt = _ "panic" IDEN_BOUNDARY _ ";" _ {
  return { type: 'PanicStmt' };
}

// (* 返回语句 *)
return_stmt = _ "return" IDEN_BOUNDARY _ value:expression? _ ";" _ {
  return { type: 'ReturnStmt', value: value === null ? null : value };
}

// (* 空语句 *)
empty_stmt = _ ";" _ {
  return { type: 'EmptyStmt' };
}

// (* 表达式 *)
expression = _ target:left_value op:assign value:expression _ {
    return { type: 'Assign', target, op, value };
  }
  / right_value

assign = _ op:( "||=" / "&&="
              / "|=" / "^=" / "&=" / "<<=" / ">>="
              / "+=" / "-=" / "**=" / "*=" / "/=" / "%="
              / "=" ) _ {
  return op;
}

// (* 左右值 *)
left_value = _ base:(
      name:IDEN { return { type: 'Identifier', name }; }
      / s:SELF { return { type: 'Self' }; }
      / g:global_access { return g; }
      / m:member_access { return m; }
    ) chain:left_postfix* _ {
  return chainPostfix(base, chain);
}

left_postfix = member_access
             / index_access
             / exception_check

// (* 右值，这里需要降低表达式体匿名函数的优先级，防止其参与运算 *)
right_value = binary
            / expr_bodied_anon_func

expr_bodied_anon_func = _ "func" IDEN_BOUNDARY _
  body:func_expr_body _ {
  return { type: 'AnonFunc', body };
}

// (* 后缀运算 *)
global_access = _ "global" IDEN_BOUNDARY _ "." _ name:IDEN _ {
  return {
    type: 'MemberAccess',
    object: { type: 'GlobalRoot' },
    name,
  };
}

member_access = _ "." _ name:IDEN _ {
  return { type: 'MemberAccess', object: null, name };
}

index_access = _ "[" _ index:expression _ "]" _ {
  return { type: 'IndexAccess', object: null, index };
}

call = _ "(" _ args:expression_list? _ ")" _ {
  return { type: 'Call', callee: null, args: args === null ? [] : args };
}

new = _ "." _ "new" IDEN_BOUNDARY _ callee:( call )? _ {
  return { type: 'New', object: null, args: callee === null ? [] : callee.args };
}

exception_check = _ "?" _ {
  return { type: 'ExceptionCheck', target: null };
}

// (* 二元运算 *)
binary = log_or

log_or = _ first:log_and
  rest:( _ op:"||" _ right:log_and { return { op, right }; } )* _ {
  return foldBinary(first, rest);
}

log_and = _ first:bit_or
  rest:( _ op:"&&" _ right:bit_or { return { op, right }; } )* _ {
  return foldBinary(first, rest);
}

bit_or = _ first:bit_xor
  rest:( _ op:"|" _ right:bit_xor { return { op, right }; } )* _ {
  return foldBinary(first, rest);
}

bit_xor = _ first:bit_and
  rest:( _ op:"^" _ right:bit_and { return { op, right }; } )* _ {
  return foldBinary(first, rest);
}

bit_and = _ first:equality
  rest:( _ op:"&" _ right:equality { return { op, right }; } )* _ {
  return foldBinary(first, rest);
}

equality = _ left:relational
  part:(
    _ op:( "==" / "!=" ) _ right:relational { return { op, right }; }
  )? _ {
  return part === null
    ? left
    : { type: 'Binary', op: part.op, left, right: part.right };
}

// 注意：PEG 有序选择中 "<=" / ">=" 必须排在 "<" / ">" 之前
relational = _ left:shift
  part:(
    _ op:( "<=" / ">=" / "<" / ">" ) _ right:shift { return { op, right }; }
  )? _ {
  return part === null
    ? left
    : { type: 'Binary', op: part.op, left, right: part.right };
}

shift = _ first:additive
  rest:(
    _ op:( "<<" / ">>" ) _ right:additive { return { op, right }; }
  )* _ {
  return foldBinary(first, rest);
}

additive = _ first:multiplicative
  rest:(
    _ op:( "+" / "-" ) _ right:multiplicative { return { op, right }; }
  )* _ {
  return foldBinary(first, rest);
}

multiplicative = _ first:unary
  rest:(
    _ op:( "*" / "/" / "%" ) _ right:unary { return { op, right }; }
  )* _ {
  return foldBinary(first, rest);
}

// 幂运算的优先级比单目运算更高；右结合（右侧为 unary，可继续进入 exponent）
exponent = _ base:primary chain:postfix*
  power:( "**" _ right:unary { return right; } )? _ {
  let node = chainPostfix(base, chain);
  if (power !== null) {
    node = { type: 'Binary', op: '**', left: node, right: power };
  }
  return node;
}

// (* 单目运算 *)
unary = _ op:( "!" / "~" / "+" / "-" ) _ operand:unary {
      return { type: 'Unary', op, operand };
    }
  / exponent

postfix = member_access
        / index_access
        / new
        / call
        / exception_check

// (* 构成表达式的主要单位 *)
// 注意：PEG 中 FLOAT 必须排在 INT 之前，否则 `1.5` 会被 INT 先匹配成 `1`
primary = _ value:(
      name:IDEN { return { type: 'Identifier', name }; }
    / raw:FLOAT {
        return { type: 'FloatLiteral', raw, value: Number(raw) };
      }
    / raw:INT {
        return { type: 'IntLiteral', raw, value: Number(raw) };
      }
    / raw:STRING { return { type: 'StringLiteral', raw }; }
    / TRUE { return { type: 'BoolLiteral', value: true }; }
    / FALSE { return { type: 'BoolLiteral', value: false }; }
    / UNIT { return { type: 'UnitLiteral' }; }
    / SELF { return { type: 'Self' }; }
    / g:global_access { return g; }
    / m:member_access { return m; }
    / a:array_literal { return a; }
    / l:list_literal { return l; }
    / f:block_bodied_anon_func { return f; }
    / c:anon_class { return c; }
    / n:native { return n; }
    / "(" _ e:expression _ ")" _ {
        return { type: 'Group', expression: e };
      }
  ) _ {
  return value;
}

// (* 列表字面量 *)
array_literal = _ "[" _ size:expression _ "]" _ {
  return { type: 'ArrayLiteral', size };
}

list_literal = _ "{" _ elements:expression_list? _ "}" _ {
  return { type: 'ListLiteral', elements: elements === null ? [] : elements };
}

// (* 块体匿名函数和匿名类 *)
block_bodied_anon_func = _ "func" IDEN_BOUNDARY _
  body:func_block_body _ {
  return { type: 'AnonFunc', body };
}

anon_class = _ "class" IDEN_BOUNDARY _ body:class_body _ {
  return { type: 'AnonClass', body };
}

// (* 外部库调用 *)
native = _ "native" IDEN_BOUNDARY _ "(" _ args:expression_list _ ")" _ {
  return { type: 'NativeCall', args };
}

// (* 表达式列表 *)
expression_list = _ first:expression
  rest:( _ "," _ item:expression { return item; } )* _ {
  return [first, ...rest];
}

// (* 标识符列表 *)
identifier_list = _ first:IDEN
  rest:( _ "," _ item:IDEN { return item; } )* _ {
  return [first, ...rest];
}

// (* 限定标识符 *)
qualified_iden = _ isGlobal:("global" IDEN_BOUNDARY _ "." _ { return true; })?
  first:IDEN
  rest:( _ "." _ item:IDEN { return item; } )* _ {
  return {
    type: 'QualifiedIden',
    names: [first, ...rest],
    isGlobal: isGlobal === true,
  };
}

// (* 词法层 *)

// (* 输入结束 *)
EOF = !.

// (* 空白符 *)
WHITESPACE = [ \t\r\n]+

// (* 行注释 *)
COMMENT = "//" [^\r\n]*

// 空白与注释跳过规则（插入在语法规则的 token 之间）
_ = ( WHITESPACE / COMMENT )*

// (* 标识符边界 *)
IDEN_BOUNDARY = ![A-Za-z0-9_]

// (* 关键字 *)
KEYWORD = KEYWORD_SET IDEN_BOUNDARY {
  return text();
}

KEYWORD_SET = "class" / "init" / "new" / "from" / "import" 
              / "func" / "def" / "module"
              / "if" / "elif" / "else"
              / "for" / "in" / "while" / "continue" / "break"
              / "native" / "panic" / "return"
              / "true" / "false" / "unit" / "self" / "global"

// (* 布尔字面量 *)
TRUE = "true" IDEN_BOUNDARY {
  return "true";
}

FALSE = "false" IDEN_BOUNDARY {
  return "false";
}

// (* 单元字面量 *)
UNIT = "unit" IDEN_BOUNDARY {
  return "unit";
}

// (* 成员所处的容器 *)
SELF = "self" IDEN_BOUNDARY {
  return "self";
}

// (* 标识符 *)
IDEN = "@"? !( KEYWORD_SET IDEN_BOUNDARY ) [A-Za-z_] [A-Za-z0-9_]* {
  return text();
}

// (* 整数。支持十六进制、十进制、八进制、二进制。大小写不敏感 *)
INT = HEX_INT
    / BIN_INT
    / OCT_INT
    / DEC_INT

HEX_INT = "0" [xX] [0-9A-Fa-f]+ {
  return text();
}

DEC_INT = ( "0" / [1-9] [0-9]* ) {
  return text();
}

OCT_INT = "0" [oO] [0-7]+ {
  return text();
}

BIN_INT = "0" [bB] [01]+ {
  return text();
}

// (* 浮点数。双精度，支持小数写法和指数写法 *)
FLOAT = ( [0-9]+ "." [0-9]+ ( [eE] [+-]? [0-9]+ )? ) {
  return text();
}

// (* 字符串。转义设计参考自C语言 *)
STRING = raw:$("\"" ( STRING_CHAR / STRING_ESC )* "\"") {
  return raw;
}

STRING_CHAR = [^"\\\r\n]

STRING_ESC = "\\" (
      ['"?\\abfnrtv]
    / [0-7] [0-7]? [0-7]?
    / "x" [0-9A-Fa-f]+
    / "u" [0-9A-Fa-f] [0-9A-Fa-f] [0-9A-Fa-f] [0-9A-Fa-f]
    / "U" [0-9A-Fa-f] [0-9A-Fa-f] [0-9A-Fa-f] [0-9A-Fa-f]
          [0-9A-Fa-f] [0-9A-Fa-f] [0-9A-Fa-f] [0-9A-Fa-f]
  )
