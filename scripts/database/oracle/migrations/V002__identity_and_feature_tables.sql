prompt --- V002 identity and feature tables ---

declare
    function table_exists(p_table varchar2) return boolean is v_count number;
    begin select count(*) into v_count from user_tables where table_name = upper(p_table); return v_count > 0; end;
    function column_exists(p_table varchar2, p_column varchar2) return boolean is v_count number;
    begin select count(*) into v_count from user_tab_columns where table_name = upper(p_table) and column_name = upper(p_column); return v_count > 0; end;
    function index_exists(p_index varchar2) return boolean is v_count number;
    begin select count(*) into v_count from user_indexes where index_name = upper(p_index); return v_count > 0; end;
    procedure ensure_column(p_table varchar2, p_column varchar2, p_definition varchar2) is
    begin
        if not column_exists(p_table, p_column) then
            execute immediate 'alter table ' || dbms_assert.simple_sql_name(p_table) || ' add (' || p_definition || ')';
        end if;
    end;
    procedure ensure_index(p_name varchar2, p_ddl varchar2) is
    begin if not index_exists(p_name) then execute immediate p_ddl; end if; end;
    procedure make_nullable_if_needed(p_table varchar2, p_column varchar2) is v_nullable varchar2(1);
    begin
        select nullable into v_nullable from user_tab_columns where table_name = upper(p_table) and column_name = upper(p_column);
        if v_nullable = 'N' then
            execute immediate 'alter table ' || dbms_assert.simple_sql_name(p_table) || ' modify (' || dbms_assert.simple_sql_name(p_column) || ' null)';
        end if;
    end;
begin
    if not table_exists('TK_USERS') then
        execute immediate q'~
            create table tk_users (
                user_id number generated always as identity,
                username varchar2(100) not null,
                display_name varchar2(100),
                password_hash varchar2(255),
                status varchar2(20) default 'ACTIVE' not null,
                role_code varchar2(30) default 'USER' not null,
                admin_enabled number(1) default 0 not null,
                created_at timestamp default systimestamp not null,
                updated_at timestamp default systimestamp not null,
                last_login_at timestamp,
                constraint tk_users_pk primary key (user_id),
                constraint tk_users_username_uk unique (username),
                constraint tk_users_status_ck check (status in ('ACTIVE', 'DISABLED')),
                constraint tk_users_role_ck check (role_code in ('USER', 'PARENT', 'ADMIN')),
                constraint tk_users_admin_enabled_ck check (admin_enabled in (0, 1))
            )
        ~';
    end if;
    ensure_column('TK_USERS', 'ADMIN_ENABLED', 'admin_enabled number(1) default 0 not null');

    if not table_exists('TK_USER_MODULE_ACCESS') then
        execute immediate q'~
            create table tk_user_module_access (
                user_id number not null,
                module_code varchar2(50) not null,
                created_at timestamp default systimestamp not null,
                constraint tk_uma_user_fk foreign key (user_id) references tk_users(user_id),
                constraint tk_uma_pair_uk unique (user_id, module_code)
            )
        ~';
    end if;

    if not table_exists('TK_USER_SESSIONS') then
        execute immediate q'~
            create table tk_user_sessions (
                session_id number generated always as identity,
                user_id number not null,
                token_hash varchar2(64) not null,
                created_at timestamp default systimestamp not null,
                expires_at timestamp not null,
                revoked_at timestamp,
                constraint tk_user_sessions_pk primary key (session_id),
                constraint tk_user_sessions_token_uk unique (token_hash),
                constraint tk_user_sessions_user_fk foreign key (user_id) references tk_users(user_id)
            )
        ~';
    end if;

    if not table_exists('TK_RELATIONS') then
        execute immediate q'~
            create table tk_relations (
                relation_id number generated always as identity,
                parent_user_id number not null,
                child_user_id number not null,
                relation_type varchar2(30) default 'GUARDIAN' not null,
                status varchar2(20) default 'ACTIVE' not null,
                created_at timestamp default systimestamp not null,
                constraint tk_relations_pk primary key (relation_id),
                constraint tk_relations_parent_fk foreign key (parent_user_id) references tk_users(user_id),
                constraint tk_relations_child_fk foreign key (child_user_id) references tk_users(user_id),
                constraint tk_relations_pair_uk unique (parent_user_id, child_user_id, relation_type),
                constraint tk_relations_status_ck check (status in ('ACTIVE', 'DISABLED'))
            )
        ~';
    end if;

    if not table_exists('TK_MODULE_ACCESS') then
        execute immediate q'~
            create table tk_module_access (
                module_code varchar2(50),
                access_level varchar2(30) default 'SUPER_ADMIN_ONLY' not null,
                created_at timestamp default systimestamp not null,
                updated_at timestamp default systimestamp not null,
                constraint tk_module_access_pk primary key (module_code),
                constraint tk_module_access_level_ck check (access_level in ('SUPER_ADMIN_ONLY', 'ADMIN_ROLE'))
            )
        ~';
    end if;

    if not table_exists('TK_PERSONAL_SECRETS') then
        execute immediate q'~
            create table tk_personal_secrets (
                secret_id number generated always as identity,
                user_id number,
                owner_username varchar2(100) not null,
                system_name varchar2(200) not null,
                login_url varchar2(1000),
                username_cipher clob,
                username_nonce varchar2(64),
                password_cipher clob,
                password_nonce varchar2(64),
                notes_cipher clob,
                notes_nonce varchar2(64),
                tags varchar2(500),
                key_version number default 1 not null,
                created_at timestamp default systimestamp not null,
                updated_at timestamp,
                constraint tk_personal_secrets_pk primary key (secret_id),
                constraint tk_personal_secret_user_fk foreign key (user_id) references tk_users(user_id)
            )
        ~';
    end if;
    make_nullable_if_needed('TK_PERSONAL_SECRETS', 'PASSWORD_CIPHER');
    make_nullable_if_needed('TK_PERSONAL_SECRETS', 'PASSWORD_NONCE');

    if not table_exists('TK_MEDIA_ASSETS') then
        execute immediate q'~
            create table tk_media_assets (
                media_id number generated always as identity,
                public_id varchar2(80) not null,
                owner_user_id number,
                storage_type varchar2(20) default 'LOCAL' not null,
                object_key varchar2(1000) not null,
                original_filename varchar2(255),
                content_type varchar2(100) not null,
                size_bytes number not null,
                sha256 varchar2(64) not null,
                created_at timestamp default systimestamp not null,
                deleted_at timestamp,
                constraint tk_media_assets_pk primary key (media_id),
                constraint tk_media_assets_public_uk unique (public_id),
                constraint tk_media_assets_storage_ck check (storage_type in ('LOCAL'))
            )
        ~';
    end if;

    if not table_exists('TK_BLOG_PUBLISH_CONFIGS') then
        execute immediate q'~
            create table tk_blog_publish_configs (
                config_id number generated always as identity,
                user_id number,
                owner_username varchar2(100),
                blog_type varchar2(50) default 'METAWEBLOG_API' not null,
                blog_url varchar2(500) not null,
                username varchar2(100) not null,
                password_value varchar2(500) not null,
                api_url varchar2(500) not null,
                blog_name varchar2(200),
                blog_id varchar2(200),
                is_default number(1) default 0 not null,
                created_at timestamp default systimestamp not null,
                updated_at timestamp default systimestamp not null,
                constraint tk_blog_publish_configs_pk primary key (config_id),
                constraint tk_blog_publish_cfg_user_fk foreign key (user_id) references tk_users(user_id),
                constraint tk_blog_publish_cfg_type_ck check (blog_type in ('METAWEBLOG_API')),
                constraint tk_blog_publish_cfg_default_ck check (is_default in (0, 1))
            )
        ~';
    end if;
    ensure_column('TK_BLOG_PUBLISH_CONFIGS', 'OWNER_USERNAME', 'owner_username varchar2(100)');

    ensure_index('TK_USER_SESSIONS_USER_IDX', 'create index tk_user_sessions_user_idx on tk_user_sessions (user_id, expires_at)');
    ensure_index('TK_RELATIONS_PARENT_IDX', 'create index tk_relations_parent_idx on tk_relations (parent_user_id, status)');
    ensure_index('TK_RELATIONS_CHILD_STATUS_IDX', 'create index tk_relations_child_status_idx on tk_relations (child_user_id, status)');
    ensure_index('TK_USERS_STATUS_USERNAME_IDX', 'create index tk_users_status_username_idx on tk_users (status, username)');
    ensure_index('TK_PERSONAL_SECRET_OWNER_NAME_IDX', 'create index tk_personal_secret_owner_name_idx on tk_personal_secrets (owner_username, system_name)');
    ensure_index('TK_PERSONAL_SECRET_OWNER_UPDATED_IDX', 'create index tk_personal_secret_owner_updated_idx on tk_personal_secrets (owner_username, updated_at desc)');
    ensure_index('TK_MEDIA_ASSETS_OWNER_IDX', 'create index tk_media_assets_owner_idx on tk_media_assets (owner_user_id, created_at desc)');
    ensure_index('TK_MEDIA_ASSETS_PUBLIC_IDX', 'create index tk_media_assets_public_idx on tk_media_assets (public_id, deleted_at)');
    ensure_index('TK_BLOG_PUBLISH_CFG_OWNER_IDX', 'create index tk_blog_publish_cfg_owner_idx on tk_blog_publish_configs (owner_username, is_default, updated_at)');

    merge into tk_schema_migrations target
    using (select '002' migration_id, 'Identity and feature tables' description from dual) source
    on (target.migration_id = source.migration_id)
    when matched then update set target.description = source.description
    when not matched then insert (migration_id, description) values (source.migration_id, source.description);
    commit;
end;
/
