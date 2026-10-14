-- Ensure cancel_session returns jsonb (frontend expects jsonb, not uuid)
CREATE OR REPLACE FUNCTION cancel_session(
  p_session_id uuid,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid;
BEGIN
  SELECT table_id INTO v_table_id
  FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  UPDATE billiard_sessions
  SET status = 'cancelled',
      cancelled_at = now(),
      cancel_reason = p_reason
  WHERE id = p_session_id;

  UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;

  PERFORM audit_log('cancel', 'session', p_session_id, NULL,
    jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('session_id', p_session_id, 'status', 'cancelled');
END;
$$;

GRANT EXECUTE ON FUNCTION cancel_session(uuid, text) TO authenticated;