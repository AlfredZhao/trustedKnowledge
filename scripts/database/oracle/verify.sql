prompt --- Final schema verification ---

declare
    type name_list is table of varchar2(128);
    v_tables name_list := name_list(
        'TK_SCHEMA_MIGRATIONS', 'T_CURRENT', 'T_HISTORY', 'AI_QA_LIB',
        'AI_TODO_ITEMS', 'AI_BLOG_FACTORY', 'T_ENGLISH', 'TK_USERS',
        'TK_USER_MODULE_ACCESS', 'TK_USER_SESSIONS', 'TK_RELATIONS',
        'TK_MODULE_ACCESS', 'TK_PERSONAL_SECRETS', 'TK_MEDIA_ASSETS',
        'TK_BLOG_PUBLISH_CONFIGS', 'AI_LLM_MODEL_CONFIGS',
        'AI_HISTORY_ONTOLOGY_TERMS', 'AI_HISTORY_ASK_QUICK_QUESTIONS',
        'TK_LLM_USAGE_SAMPLES'
    );
    v_count number;
    v_missing varchar2(4000);
    v_invalid varchar2(4000);
begin
    for i in 1 .. v_tables.count loop
        select count(*) into v_count from user_tables where table_name = v_tables(i);
        if v_count = 0 then
            v_missing := v_missing || case when v_missing is null then null else ', ' end || v_tables(i);
        end if;
    end loop;

    select count(*) into v_count
    from tk_schema_migrations
    where migration_id = '004';
    if v_count = 0 then
        v_missing := v_missing || case when v_missing is null then null else ', ' end || 'MIGRATION 004';
    end if;

    for item in (
        select object_name, object_type
        from user_objects
        where object_name in ('TRI_T_CURRENT', 'TK_VECTOR_MAINTENANCE', 'V_LLM_USAGE')
          and status <> 'VALID'
    ) loop
        v_invalid := v_invalid || case when v_invalid is null then null else ', ' end || item.object_type || ' ' || item.object_name;
    end loop;

    if v_missing is not null then
        raise_application_error(-20020, 'Missing Trusted Knowledge schema objects: ' || v_missing);
    end if;
    if v_invalid is not null then
        raise_application_error(-20021, 'Invalid Trusted Knowledge schema objects: ' || v_invalid);
    end if;

    select count(*) into v_count
    from user_mining_models
    where model_name = 'BGE_BASE' and mining_function = 'EMBEDDING';

    if v_count = 0 then
        dbms_output.put_line('WARNING: BGE_BASE is not installed. Semantic search and vector refresh are disabled.');
    else
        dbms_output.put_line('BGE_BASE embedding model is available.');
    end if;

    dbms_output.put_line('Trusted Knowledge schema verification passed.');
end;
/
