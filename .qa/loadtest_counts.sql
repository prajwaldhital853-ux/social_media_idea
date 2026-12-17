SELECT 'SELECT ' || quote_literal(table_name) || ', count(*) FROM ' || quote_ident(table_schema) || '.' || quote_ident(table_name) || ';'
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name
\gexec
