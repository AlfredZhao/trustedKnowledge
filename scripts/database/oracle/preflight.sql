prompt --- Preflight checks ---

declare
    v_user             varchar2(128) := sys_context('USERENV', 'SESSION_USER');
    v_version_banner   varchar2(4000);
    v_max_string_size  varchar2(30);
    v_charset          varchar2(100);
    v_missing          varchar2(4000);

    procedure require_privilege(p_privilege varchar2) is
        v_count number;
    begin
        select count(*)
        into v_count
        from session_privs
        where privilege = upper(p_privilege);

        if v_count = 0 then
            v_missing := v_missing || case when v_missing is null then null else ', ' end || upper(p_privilege);
        end if;
    end;
begin
    if v_user in ('SYS', 'SYSTEM') then
        raise_application_error(-20001, 'Do not install Trusted Knowledge objects in SYS or SYSTEM.');
    end if;

    select max(banner)
    into v_version_banner
    from v$version
    where banner like 'Oracle AI Database 26ai%';

    if v_version_banner is null then
        raise_application_error(-20002, 'Oracle AI Database 26ai is required.');
    end if;

    select value
    into v_max_string_size
    from v$parameter
    where name = 'max_string_size';

    if upper(v_max_string_size) <> 'EXTENDED' then
        raise_application_error(-20003, 'MAX_STRING_SIZE=EXTENDED is required for VARCHAR2(32767) content columns.');
    end if;

    select value
    into v_charset
    from nls_database_parameters
    where parameter = 'NLS_CHARACTERSET';

    if upper(v_charset) <> 'AL32UTF8' then
        raise_application_error(-20004, 'NLS_CHARACTERSET=AL32UTF8 is required. Current value: ' || v_charset);
    end if;

    require_privilege('CREATE TABLE');
    require_privilege('CREATE VIEW');
    require_privilege('CREATE PROCEDURE');
    require_privilege('CREATE TRIGGER');
    require_privilege('CREATE JOB');

    if v_missing is not null then
        raise_application_error(-20005, 'Missing schema migration privileges: ' || v_missing);
    end if;

    dbms_output.put_line('Schema: ' || v_user);
    dbms_output.put_line('Database: ' || v_version_banner);
    dbms_output.put_line('MAX_STRING_SIZE: ' || v_max_string_size);
    dbms_output.put_line('Character set: ' || v_charset);
end;
/
