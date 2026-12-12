-- Integridad del registro de accesos (ISO/IEC 27001 A.8.15): auth.auth_event es de solo
-- inserción para la API (app_admin). Se puede borrar por retención, nunca modificar.
REVOKE UPDATE ON auth.auth_event FROM app_admin;
--> statement-breakpoint
COMMENT ON TABLE auth.auth_event IS 'Eventos de acceso (inicio de sesión, 2FA, contraseñas, sesiones). Sin contraseñas, códigos ni tokens. Solo inserción y borrado por retención.';
--> statement-breakpoint
COMMENT ON TABLE auth.login_throttle IS 'Intentos fallidos de inicio de sesión por cuenta (acct:) e IP (ip:) con bloqueo progresivo.';
