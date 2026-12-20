// 语法树节点。每个节点都有 kind 与 loc（源码位置），其余字段按 kind 不同。
// 字段形状与 spec/grammar/grammar.peggy 的动作返回值保持一致（额外带 loc）。

export class Node {
  constructor(kind, loc, fields = {}) {
    this.kind = kind;
    this.loc = loc;
    Object.assign(this, fields);
  }
}

// 节点一览（kind → 字段）：
// Program          { body: Statement[] }
// ExprStmt         { expression }
// Import           { source: StringLiteral | QualifiedIden }
// ModuleDecl       { names: QualifiedIden[], body: ModuleBody }
// ModuleExpr       { target: QualifiedIden, sources: QualifiedIden[] }
// ModuleBody       { body: Statement[] }
// ClassDecl        { name: string, body: ClassBody }
// ClassBody        { params: ClassInitParam[], body: ClassBlock | ClassSingle }
// ClassInitParam   { name: string, isDef: boolean }
// ClassBlock       { body: ClassBodyStmt[] }
// ClassSingle      { stmt: ClassBodyStmt }
// InitBlock        { body: Block }
// ClassImportSingle   { module: QualifiedIden }
// ClassImportMultiple { module: QualifiedIden, names: string[] }
// VarDecl          { items: VarItem[] }
// VarItem          { name: string, init: Expression | null }
// FuncDecl         { name: string, body: FuncBlockBody | FuncExprBody }
// FuncBlockBody    { params: string[], body: Block }
// FuncExprBody     { params: string[], expression: Expression }
// MultiStmtBlock   { body: Statement[] }
// SingleStmtBlock  { stmt: Statement }
// IfStmt           { condition, consequent: Block,
//                   elifs: { condition, block }[], alternate: Block | null }
// WhileStmt        { condition, body: Block }
// ForStmt          { name: string, items: Expression[], body: Block }
// BreakStmt        {}
// ContinueStmt     {}
// PanicStmt        {}
// ReturnStmt       { value: Expression | null }
// EmptyStmt        {}
// Assign           { target: Expression, op: string, value: Expression }
// Binary           { op: string, left: Expression, right: Expression }
// Unary            { op: string, operand: Expression }
// MemberAccess     { object: Expression | GlobalRoot | null,
//                   name: string }（object 为 null 表示省略的 self）
// GlobalRoot       {}
// IndexAccess      { object: Expression, index: Expression }
// Call             { callee: Expression, args: Expression[] }
// New              { object: Expression, args: Expression[] }
// ExceptionCheck   { target: Expression }
// AnonFunc         { body: FuncBlockBody | FuncExprBody }
// AnonClass        { body: ClassBody }
// NativeCall       { args: Expression[] }
// ArrayLiteral     { size: Expression }
// ListLiteral      { elements: Expression[] }
// Group            { expression: Expression }
// Identifier       { name: string }
// Self             {}
// IntLiteral       { raw: string, value: bigint }
// FloatLiteral     { raw: string, value: number }
// StringLiteral    { raw: string, value: string }
// BoolLiteral      { value: boolean }
// UnitLiteral      {}
// QualifiedIden    { names: string[], isGlobal: boolean }
