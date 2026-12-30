(function_declaration
  name: [
    (identifier) @name
    (dot_index_expression
      field: (identifier) @name)
  ]) @definition.function

(function_declaration
  name: (method_index_expression
    method: (identifier) @name)) @definition.method

(assignment_statement
  (variable_list
    .
    name: [
      (identifier) @name
      (dot_index_expression
        field: (identifier) @name)
    ])
  (expression_list
    .
    value: (arrow_function))) @definition.function

(variable_declaration
  (variable_list
    .
    name: (identifier) @name)
  (expression_list
    .
    value: (arrow_function))) @definition.function

(table_constructor
  (field
    name: (identifier) @name
    value: (arrow_function))) @definition.function

(function_call
  name: [
    (identifier) @name
    (dot_index_expression
      field: (identifier) @name)
    (method_index_expression
      method: (identifier) @name)
  ]) @reference.call

(class_declaration
  name: (identifier) @name) @definition.class

(class_method
  name: (identifier) @name) @definition.method

(type_declaration
  name: (type_identifier) @name) @definition.type
