(function_declaration name: (identifier) @name) @def.function
(source_file (variable_declaration (identifier) @name) @def.const)
(struct_declaration (variable_declaration (identifier) @name) @def.const)
(container_field name: (identifier) @name) @def.field
(test_declaration (string) @name) @def.test
