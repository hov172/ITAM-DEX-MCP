# Tool names

Every tool this server registers, with what it can do. Use these exact names in `ITAM_TOOL_ALLOWLIST` and `ITAM_TOOL_DENYLIST`
(see [Choosing which tools to expose](tools.md#choosing-which-tools-to-expose)). The list is checked against the real registry by
`test/toolNamesDoc.test.mjs`, so a new or renamed tool fails the test until this file is regenerated.

Kinds: **read** changes nothing; **write (medium|high|critical)** changes ITAM/DEX and goes through the
[write-safety gate](write-safety.md) at that tier; **writes a file** saves a report under `reports/` and changes nothing in ITAM.

| Tool | Kind |
|---|---|
| `export_itam_report` | writes a file |
| `generate_itam_audit_report` | writes a file |
| `itam_add_device_associations` | write (medium) |
| `itam_add_policy_computers` | write (medium) |
| `itam_add_policy_products` | write (medium) |
| `itam_add_policy_users` | write (medium) |
| `itam_assets_overview` | read |
| `itam_build_custom_report` | read |
| `itam_cancel_queued_command` | write (high) |
| `itam_change_queued_command` | write (critical) |
| `itam_check_permissions` | read |
| `itam_check_report` | read |
| `itam_computer_add_document_references` | write (medium) |
| `itam_computer_delete_stored_document` | write (high) |
| `itam_computer_get_a_document_reference` | read |
| `itam_computer_get_stored_document` | read |
| `itam_computer_list_document_references` | read |
| `itam_computer_list_stored_documents` | read |
| `itam_computer_modify_a_document_reference` | write (medium) |
| `itam_computer_remove_a_document_reference` | write (high) |
| `itam_computer_remove_document_references` | write (high) |
| `itam_computer_store_a_document` | write (medium) |
| `itam_create_action` | write (high) |
| `itam_create_action_model` | write (high) |
| `itam_create_computer` | write (medium) |
| `itam_create_custom_report` | write (high) |
| `itam_create_date_range` | write (medium) |
| `itam_create_device` | write (medium) |
| `itam_create_map` | write (medium) |
| `itam_create_map_set` | write (medium) |
| `itam_create_policy` | write (medium) |
| `itam_create_product` | write (medium) |
| `itam_create_purchase` | write (medium) |
| `itam_create_store_report` | write (medium) |
| `itam_create_template` | write (medium) |
| `itam_create_time_set` | write (medium) |
| `itam_create_user` | write (medium) |
| `itam_delete_action` | write (high) |
| `itam_delete_action_model` | write (high) |
| `itam_delete_computer` | write (high) |
| `itam_delete_date_range` | write (high) |
| `itam_delete_device` | write (high) |
| `itam_delete_dex_settings_nested_object` | write (high) |
| `itam_delete_dex_settings_object` | write (high) |
| `itam_delete_map` | write (high) |
| `itam_delete_map_set` | write (high) |
| `itam_delete_policy` | write (high) |
| `itam_delete_product` | write (high) |
| `itam_delete_purchase` | write (high) |
| `itam_delete_remediation_script` | write (high) |
| `itam_delete_report` | write (high) |
| `itam_delete_template` | write (high) |
| `itam_delete_time_set` | write (high) |
| `itam_delete_user` | write (high) |
| `itam_device_add_document_references` | write (medium) |
| `itam_device_delete_stored_document` | write (high) |
| `itam_device_get_a_document_reference` | read |
| `itam_device_get_stored_document` | read |
| `itam_device_list_document_references` | read |
| `itam_device_list_stored_documents` | read |
| `itam_device_modify_a_document_reference` | write (medium) |
| `itam_device_remove_a_document_reference` | write (high) |
| `itam_device_remove_document_references` | write (high) |
| `itam_device_store_a_document` | write (medium) |
| `itam_dex_delete_dex_client_logo_delete_dex_logo` | write (high) |
| `itam_dex_delete_dex_client_logo_delete_dex_logo_svg` | write (high) |
| `itam_dex_get_dex_client_logo_get_dex_logo` | read |
| `itam_dex_get_dex_client_logo_get_dex_logo_svg` | read |
| `itam_dex_upload_dex_client_logo_put_dex_logo` | write (medium) |
| `itam_dex_upload_dex_client_logo_put_dex_logo_svg` | write (medium) |
| `itam_get_a_policy_computer` | read |
| `itam_get_a_policy_product` | read |
| `itam_get_a_policy_user` | read |
| `itam_get_action` | read |
| `itam_get_action_model` | read |
| `itam_get_column` | read |
| `itam_get_computer` | read |
| `itam_get_date_range` | read |
| `itam_get_device` | read |
| `itam_get_device_association` | read |
| `itam_get_dex_defaults` | read |
| `itam_get_dex_defaults_nested_object` | read |
| `itam_get_dex_defaults_object` | read |
| `itam_get_dex_settings` | read |
| `itam_get_dex_settings_nested_object` | read |
| `itam_get_dex_settings_object` | read |
| `itam_get_info_property` | read |
| `itam_get_map` | read |
| `itam_get_map_set` | read |
| `itam_get_policy` | read |
| `itam_get_product` | read |
| `itam_get_purchase` | read |
| `itam_get_queued_command` | read |
| `itam_get_remediation_effectiveness` | read |
| `itam_get_remediation_script` | read |
| `itam_get_report` | read |
| `itam_get_row` | read |
| `itam_get_sql_table_schema` | read |
| `itam_get_template` | read |
| `itam_get_time_set` | read |
| `itam_get_user` | read |
| `itam_get_view` | read |
| `itam_license_compliance` | read |
| `itam_list_action_models` | read |
| `itam_list_actions` | read |
| `itam_list_columns` | read |
| `itam_list_computers` | read |
| `itam_list_date_ranges` | read |
| `itam_list_device_associations` | read |
| `itam_list_devices` | read |
| `itam_list_divisions` | read |
| `itam_list_information` | read |
| `itam_list_map_sets` | read |
| `itam_list_maps` | read |
| `itam_list_policies` | read |
| `itam_list_policy_computers` | read |
| `itam_list_policy_products` | read |
| `itam_list_policy_users` | read |
| `itam_list_products` | read |
| `itam_list_purchases` | read |
| `itam_list_remediation_effectiveness` | read |
| `itam_list_remediation_scripts` | read |
| `itam_list_reports` | read |
| `itam_list_rows` | read |
| `itam_list_sql_tables` | read |
| `itam_list_templates` | read |
| `itam_list_time_sets` | read |
| `itam_list_topics` | read |
| `itam_list_users` | read |
| `itam_list_views` | read |
| `itam_modify_a_device_association` | write (medium) |
| `itam_modify_a_policy_computer` | write (medium) |
| `itam_modify_a_policy_product` | write (medium) |
| `itam_modify_a_policy_user` | write (medium) |
| `itam_modify_action` | write (high) |
| `itam_modify_action_model` | write (high) |
| `itam_modify_computer` | write (medium) |
| `itam_modify_date_range` | write (medium) |
| `itam_modify_device` | write (medium) |
| `itam_modify_map` | write (medium) |
| `itam_modify_map_set` | write (medium) |
| `itam_modify_policy` | write (medium) |
| `itam_modify_product` | write (medium) |
| `itam_modify_purchase` | write (medium) |
| `itam_modify_report` | write (medium) |
| `itam_modify_time_set` | write (medium) |
| `itam_modify_user` | write (medium) |
| `itam_post_an_sql_query` | read |
| `itam_purchase_add_document_references` | write (medium) |
| `itam_purchase_delete_stored_document` | write (high) |
| `itam_purchase_get_a_document_reference` | read |
| `itam_purchase_get_stored_document` | read |
| `itam_purchase_list_document_references` | read |
| `itam_purchase_list_stored_documents` | read |
| `itam_purchase_modify_a_document_reference` | write (medium) |
| `itam_purchase_remove_a_document_reference` | write (high) |
| `itam_purchase_remove_document_references` | write (high) |
| `itam_purchase_store_a_document` | write (medium) |
| `itam_query` | read |
| `itam_queue_command_on_a_computer` | write (critical) |
| `itam_queue_command_on_several_computers` | write (critical) |
| `itam_remove_a_device_association` | write (high) |
| `itam_remove_a_policy_computer` | write (high) |
| `itam_remove_a_policy_product` | write (high) |
| `itam_remove_a_policy_user` | write (high) |
| `itam_remove_device_associations` | write (high) |
| `itam_remove_policy_computers` | write (high) |
| `itam_remove_policy_products` | write (high) |
| `itam_remove_policy_users` | write (high) |
| `itam_replace_action` | write (high) |
| `itam_replace_action_model` | write (high) |
| `itam_replace_dex_settings_nested_object` | write (medium) |
| `itam_report_catalog` | read |
| `itam_report_data` | read |
| `itam_report_modify_template_patch` | write (medium) |
| `itam_report_modify_template_put` | write (medium) |
| `itam_report_options` | read |
| `itam_reset_remediation_effectiveness` | write (high) |
| `itam_run_an_sql_query_get` | read |
| `itam_run_an_sql_query_in_the_path` | read |
| `itam_software_audit` | read |
| `itam_update_dex_settings` | write (medium) |
| `itam_update_dex_settings_nested_object` | write (medium) |
| `itam_update_dex_settings_object` | write (medium) |
| `itam_upload_remediation_script` | write (critical) |
| `itam_user_connections` | read |
