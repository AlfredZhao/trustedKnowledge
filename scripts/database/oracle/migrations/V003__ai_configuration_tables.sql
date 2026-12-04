prompt --- V003 AI configuration tables ---

declare
    function table_exists(p_table varchar2) return boolean is v_count number;
    begin select count(*) into v_count from user_tables where table_name = upper(p_table); return v_count > 0; end;
    function column_exists(p_table varchar2, p_column varchar2) return boolean is v_count number;
    begin select count(*) into v_count from user_tab_columns where table_name = upper(p_table) and column_name = upper(p_column); return v_count > 0; end;
    function index_exists(p_index varchar2) return boolean is v_count number;
    begin select count(*) into v_count from user_indexes where index_name = upper(p_index); return v_count > 0; end;
    procedure ensure_column(p_table varchar2, p_column varchar2, p_definition varchar2) is
    begin if not column_exists(p_table,p_column) then execute immediate 'alter table ' || dbms_assert.simple_sql_name(p_table) || ' add (' || p_definition || ')'; end if; end;
    procedure ensure_index(p_name varchar2, p_ddl varchar2) is
    begin if not index_exists(p_name) then execute immediate p_ddl; end if; end;
begin
    if not table_exists('AI_LLM_MODEL_CONFIGS') then
        execute immediate q'~
            create table ai_llm_model_configs (
                id number generated always as identity,
                legacy_module_key varchar2(64),
                display_name varchar2(160),
                provider_name varchar2(100) default 'OpenAI Compatible' not null,
                base_url varchar2(1000) not null,
                model_name varchar2(200) not null,
                api_key_env_var varchar2(160) not null,
                enabled number(1) default 1 not null,
                sort_order number(8) default 0 not null,
                created_at timestamp default systimestamp not null,
                updated_at timestamp default systimestamp not null,
                constraint ai_llm_model_configs_pk primary key (id),
                constraint ai_llm_model_configs_legacy_uk unique (legacy_module_key),
                constraint ai_llm_model_configs_enabled_ck check (enabled in (0, 1))
            )
        ~';
    end if;

    if not table_exists('AI_HISTORY_ONTOLOGY_TERMS') then
        execute immediate q'~
            create table ai_history_ontology_terms (
                id number generated always as identity,
                owner_username varchar2(100) not null,
                name varchar2(100) not null,
                aliases_json varchar2(2000) default '[]' not null,
                description varchar2(1000),
                created_at timestamp default systimestamp not null,
                updated_at timestamp default systimestamp not null,
                domain_code varchar2(30) default 'history' not null,
                visibility varchar2(20) default 'PERSONAL' not null,
                shared_with_json varchar2(2000) default '[]' not null,
                constraint ai_history_ontology_terms_pk primary key (id),
                constraint ai_history_ontology_owner_domain_name_uk unique (owner_username, domain_code, name)
            )
        ~';
    end if;
    ensure_column('AI_HISTORY_ONTOLOGY_TERMS', 'DOMAIN_CODE', q'~domain_code varchar2(30) default 'history' not null~');
    ensure_column('AI_HISTORY_ONTOLOGY_TERMS', 'VISIBILITY', q'~visibility varchar2(20) default 'PERSONAL' not null~');
    ensure_column('AI_HISTORY_ONTOLOGY_TERMS', 'SHARED_WITH_JSON', q'~shared_with_json varchar2(2000) default '[]' not null~');

    if not table_exists('AI_HISTORY_ASK_QUICK_QUESTIONS') then
        execute immediate q'~
            create table ai_history_ask_quick_questions (
                id number generated always as identity,
                owner_username varchar2(100) not null,
                domain_code varchar2(30) default 'history' not null,
                question varchar2(1000) not null,
                created_at timestamp default systimestamp not null,
                updated_at timestamp default systimestamp not null,
                constraint ai_history_ask_quick_questions_pk primary key (id),
                constraint ai_history_ask_quick_question_uk unique (owner_username, domain_code, question)
            )
        ~';
    end if;

    ensure_index('AI_HISTORY_ONTOLOGY_OWNER_IDX', 'create index ai_history_ontology_owner_idx on ai_history_ontology_terms (owner_username, updated_at desc)');
    ensure_index('AI_HISTORY_ASK_QUICK_QUESTION_OWNER_IDX', 'create index ai_history_ask_quick_question_owner_idx on ai_history_ask_quick_questions (owner_username, domain_code, updated_at desc)');

    merge into tk_schema_migrations target
    using (select '003' migration_id, 'AI configuration tables' description from dual) source
    on (target.migration_id = source.migration_id)
    when matched then update set target.description = source.description
    when not matched then insert (migration_id, description) values (source.migration_id, source.description);
    commit;
end;
/
