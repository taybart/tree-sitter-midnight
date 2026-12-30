; Keywords
"return" @keyword.return

[
  "goto"
  "in"
] @keyword

[
  (scope)
  "const"
] @keyword.modifier

[
  (break_statement)
  (continue_statement)
] @keyword.repeat

"do" @keyword

[
  "while"
  "repeat"
  "until"
  "for"
] @keyword.repeat

[
  "if"
  "elseif"
  "else"
  "match"
] @keyword.conditional

"function" @keyword.function

"catch" @keyword.exception

"class" @keyword.type

(label_statement) @label

; Operators
(binary_expression
  operator: _ @operator)

(unary_expression
  operator: _ @operator)

(assignment_statement
  operator: _ @operator)

[
  "="
  "->"
  "=>"
] @operator

; Punctuations
[
  ";"
  ":"
  "::"
  ","
  "."
] @punctuation.delimiter

; Brackets
[
  "("
  ")"
  "["
  "]"
  "{"
  "}"
] @punctuation.bracket

(interpolation
  [
    "{"
    "}"
  ] @punctuation.special)

(format_spec) @string.special

; Variables
(identifier) @variable

; `_` (match anything) match arm
(match_arm
  pattern: (identifier) @character.special
  (#eq? @character.special "_"))

(match_arm
  "|" @punctuation.delimiter)

((identifier) @variable.builtin
  (#any-of? @variable.builtin "self" "super"))

((identifier) @module.builtin
  (#any-of? @module.builtin "_G" "_ENV"))

(module_reference) @module.builtin

; Constants
((identifier) @constant
  (#match? @constant "^[A-Z][A-Z_0-9]*$"))

(vararg_expression) @constant

(nil) @constant.builtin

[
  (false)
  (true)
] @boolean

; Tables
(field
  name: (identifier) @variable.member)

(dot_index_expression
  field: (identifier) @variable.member)

(table_constructor
  [
    "{"
    "}"
  ] @constructor)

(destructured_field
  key: (identifier) @variable.member)

; Functions
(parameters
  (identifier) @variable.parameter)

(parameters
  (default_parameter
    name: (identifier) @variable.parameter))

(parameters
  (vararg_expression)
  .
  (identifier) @variable.parameter)

(arrow_function
  parameters: (identifier) @variable.parameter)

; the error in `catch e { ... }`
(catch_block
  name: (identifier) @variable.parameter)

(catch_statement
  name: (identifier) @variable.parameter)

(function_declaration
  name: [
    (identifier) @function
    (dot_index_expression
      field: (identifier) @function)
  ])

(function_declaration
  name: (method_index_expression
    method: (identifier) @function.method))

(assignment_statement
  (variable_list
    .
    name: [
      (identifier) @function
      (dot_index_expression
        field: (identifier) @function)
    ])
  (expression_list
    .
    value: (arrow_function)))

(variable_declaration
  (variable_list
    .
    name: (identifier) @function)
  (expression_list
    .
    value: (arrow_function)))

(table_constructor
  (field
    name: (identifier) @function
    value: (arrow_function)))

(function_call
  name: [
    (identifier) @function.call
    (dot_index_expression
      field: (identifier) @function.call)
    (method_index_expression
      method: (identifier) @function.method.call)
  ])

(function_call
  (identifier) @function.builtin
  (#any-of? @function.builtin
    "assert" "collectgarbage" "dofile" "error" "getfenv" "getmetatable" "ipairs" "load" "loadfile"
    "loadstring" "module" "next" "pairs" "pcall" "print" "rawequal" "rawget" "rawlen" "rawset"
    "require" "select" "setfenv" "setmetatable" "tonumber" "tostring" "type" "unpack" "xpcall"))

; Others
(comment) @comment @spell

((comment) @comment.documentation
  (#match? @comment.documentation "^---"))

((comment) @comment.documentation
  (#match? @comment.documentation "^--\\s?[@]"))

(hash_bang_line) @keyword.directive

(number) @number

(string) @string

(escape_sequence) @string.escape

; Markup
(markup_tag_name) @tag

; HTML elements (lowercase, or w/ `-` / `:`); other tags are components
((markup_tag_name) @tag.builtin
  (#match? @tag.builtin "^([a-z][^.]*|[^.]*[-:][^.]*)$"))

(markup_attribute_name) @tag.attribute

(markup_opening_element
  [
    "<"
    ">"
  ] @tag.delimiter)

(markup_closing_element
  [
    "</"
    ">"
  ] @tag.delimiter)

(markup_self_closing_element
  [
    "<"
    "/>"
  ] @tag.delimiter)

(markup_attribute
  "=" @operator)

[
  (markup_expression
    [
      "{"
      "}"
    ] @punctuation.special)
  (markup_spread_attribute
    [
      "{"
      "}"
    ] @punctuation.special)
]

(markup_spread_attribute
  "..." @operator)

(markup_text) @none @spell

; Classes
(class_declaration
  name: (identifier) @type)

(class_declaration
  parent: [
    (identifier) @type
    (dot_index_expression
      field: (identifier) @type)
  ])

(class_field
  name: (identifier) @variable.member)

(class_method
  name: (identifier) @function.method)

(class_method
  "static" @keyword.modifier
  name: (identifier) @function)

; `name = (...) -> ...` / `=> ...`: a function stored on the class
(class_field
  name: (identifier) @function.method
  value: (arrow_function))

(class_method
  name: (identifier) @constructor
  (#eq? @constructor "new"))

; Types
(type_identifier) @type

((type_identifier) @type.builtin
  (#any-of? @type.builtin
    "string" "number" "boolean" "any" "unknown" "never"))

(type_declaration
  "type" @keyword.type
  name: (type_identifier) @type.definition)

(cast_expression
  "as" @keyword.operator)

(type_field
  name: (identifier) @variable.member)

(function_type_parameters
  name: (identifier) @variable.parameter)

(union_type
  "|" @operator)

(optional_type
  "?" @operator)

(type_parameters
  [
    "<"
    ">"
  ] @punctuation.bracket)

(type_arguments
  [
    "<"
    ">"
  ] @punctuation.bracket)
