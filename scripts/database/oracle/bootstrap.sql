prompt --- Migration metadata ---

declare
    v_count number;
begin
    select count(*) into v_count from user_tables where table_name = 'TK_SCHEMA_MIGRATIONS';
    if v_count = 0 then
        execute immediate q'~
            create table tk_schema_migrations (
                migration_id varchar2(30) not null,
                description varchar2(500) not null,
                checksum varchar2(64),
                applied_at timestamp default systimestamp not null,
                constraint tk_schema_migrations_pk primary key (migration_id)
            )
        ~';
    end if;
end;
/
