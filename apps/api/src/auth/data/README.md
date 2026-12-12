# auth/data

- `common-passwords.txt.gz` — 96 532 contraseñas comunes (en minúsculas, ≥ 4 caracteres, sin
  duplicados) derivadas de la lista "100k most used passwords" del NCSC del Reino Unido
  (a su vez de Have I Been Pwned), tomada de SecLists
  (`Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt`, licencia MIT;
  lista original bajo Open Government Licence v3.0). Se usa sin llamadas externas para
  rechazar contraseñas comunes o filtradas (OWASP ASVS 5.0 V6.2.4).
- Regenerar: `tr -d '\r' < lista.txt | tr 'A-Z' 'a-z' | awk 'length($0)>=4' | LC_ALL=C sort -u | gzip -9 -n`.
- En producción el Dockerfile la copia a `dist/auth-data/` (ver `src/auth/password-policy.ts`).
