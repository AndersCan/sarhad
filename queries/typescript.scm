; @def.<kind> marks a definition, @name its name. Nesting comes from containment.
(function_declaration name: (_) @name) @def.function
(generator_function_declaration name: (_) @name) @def.function
(function_signature name: (_) @name) @def.function
(class_declaration name: (_) @name) @def.class
(abstract_class_declaration name: (_) @name) @def.class
(interface_declaration name: (_) @name) @def.interface
(type_alias_declaration name: (_) @name) @def.type
(enum_declaration name: (_) @name) @def.enum
(internal_module name: (_) @name) @def.namespace
(method_definition name: (_) @name) @def.method
(abstract_method_signature name: (_) @name) @def.method
(public_field_definition name: (_) @name) @def.property
(property_signature name: (_) @name) @def.property
(method_signature name: (_) @name) @def.method
(program (lexical_declaration (variable_declarator name: (identifier) @name) @def.variable))
(program (export_statement (lexical_declaration (variable_declarator name: (identifier) @name) @def.variable)))
(program (export_statement (variable_declaration (variable_declarator name: (identifier) @name) @def.variable)))
(program (ambient_declaration (variable_declaration (variable_declarator name: (identifier) @name) @def.variable)))
(program (export_statement (ambient_declaration (variable_declaration (variable_declarator name: (identifier) @name) @def.variable))))
(program (ambient_declaration (lexical_declaration (variable_declarator name: (identifier) @name) @def.variable)))
(program (export_statement (ambient_declaration (lexical_declaration (variable_declarator name: (identifier) @name) @def.variable))))
(internal_module body: (statement_block (export_statement (ambient_declaration (variable_declaration (variable_declarator name: (identifier) @name) @def.variable)))))
(internal_module body: (statement_block (export_statement (ambient_declaration (lexical_declaration (variable_declarator name: (identifier) @name) @def.variable)))))
; A test case (`it("…", …)`, `test("…", …)`) is an entity, so editing an existing one is not a new statement.
; `describe` stays a statement: a case added inside an existing suite is a new entity, not an edit of the suite.
(call_expression
  function: (identifier) @_fn
  arguments: (arguments . [(string) (template_string)] @name)
  (#any-of? @_fn "it" "test")) @def.test
; `it.only("…", …)` and `test.only(…)`.
(call_expression
  function: (member_expression object: (identifier) @_fn property: (property_identifier) @_m)
  arguments: (arguments . [(string) (template_string)] @name)
  (#any-of? @_fn "it" "test")
  (#eq? @_m "only")) @def.test
; `test.each([...])("…", …)`.
(call_expression
  function: (call_expression function: (member_expression object: (identifier) @_fn property: (property_identifier) @_m))
  arguments: (arguments . [(string) (template_string)] @name)
  (#any-of? @_fn "it" "test")
  (#eq? @_m "each")) @def.test
