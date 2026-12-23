-- Only for the local CampusGuard development account. Existing SELECT access is required.
GRANT INSERT (person_no, display_name, binding_key, binding),
      UPDATE ( binding_key, binding, version)
  ON campus_guard.ci_account TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (user_id, organization_id, person_no, status),
      UPDATE (status, reason, reviewer_id, reviewed_at, version)
  ON campus_guard.ci_binding TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (user_id, operation, request_id, payload_summary, result_id, response_snapshot)
  ON campus_guard.ci_request_log TO 'campus_guard'@'127.0.0.1';
