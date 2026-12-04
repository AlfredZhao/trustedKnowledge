prompt --- V001 core business tables ---

declare
    function table_exists(p_table varchar2) return boolean is
        v_count number;
    begin
        select count(*) into v_count from user_tables where table_name = upper(p_table);
        return v_count > 0;
    end;

    function column_exists(p_table varchar2, p_column varchar2) return boolean is
        v_count number;
    begin
        select count(*) into v_count
        from user_tab_columns
        where table_name = upper(p_table) and column_name = upper(p_column);
        return v_count > 0;
    end;

    function index_exists(p_index varchar2) return boolean is
        v_count number;
    begin
        select count(*) into v_count from user_indexes where index_name = upper(p_index);
        return v_count > 0;
    end;

    function constraint_exists(p_table varchar2, p_constraint varchar2) return boolean is
        v_count number;
    begin
        select count(*) into v_count
        from user_constraints
        where table_name = upper(p_table) and constraint_name = upper(p_constraint);
        return v_count > 0;
    end;

    procedure ensure_column(p_table varchar2, p_column varchar2, p_definition varchar2) is
    begin
        if not column_exists(p_table, p_column) then
            execute immediate 'alter table ' || dbms_assert.simple_sql_name(p_table) || ' add (' || p_definition || ')';
        end if;
    end;

    procedure ensure_index(p_name varchar2, p_ddl varchar2) is
    begin
        if not index_exists(p_name) then execute immediate p_ddl; end if;
    end;

    procedure ensure_constraint(p_table varchar2, p_name varchar2, p_clause varchar2) is
    begin
        if not constraint_exists(p_table, p_name) then
            execute immediate 'alter table ' || dbms_assert.simple_sql_name(p_table) ||
                              ' add constraint ' || dbms_assert.simple_sql_name(p_name) || ' ' || p_clause;
        end if;
    end;

    procedure make_nullable_if_needed(p_table varchar2, p_column varchar2) is
        v_nullable varchar2(1);
    begin
        select nullable into v_nullable
        from user_tab_columns
        where table_name = upper(p_table) and column_name = upper(p_column);
        if v_nullable = 'N' then
            execute immediate 'alter table ' || dbms_assert.simple_sql_name(p_table) ||
                              ' modify (' || dbms_assert.simple_sql_name(p_column) || ' null)';
        end if;
    end;
begin
    if not table_exists('T_CURRENT') then
        execute immediate q'~
            create table t_current (
                id number generated always as identity,
                type varchar2(40) not null,
                week varchar2(20) not null,
                day varchar2(20) not null,
                content varchar2(32767),
                username varchar2(30) not null,
                learn_level number(2) default 1,
                user_id number,
                constraint t_current_pk primary key (id)
            )
        ~';
    end if;
    ensure_column('T_CURRENT', 'USER_ID', 'user_id number');
    ensure_column('T_CURRENT', 'LEARN_LEVEL', 'learn_level number(2) default 1');

    if not table_exists('T_HISTORY') then
        execute immediate q'~
            create table t_history (
                id number generated always as identity,
                type varchar2(40),
                week varchar2(20),
                day varchar2(20),
                history_date date,
                content varchar2(32767),
                username varchar2(30),
                v vector(*, *),
                v_needs_update number(1) default 0,
                learn_level number(2) default 1 not null,
                user_id number,
                constraint t_history_pk primary key (id),
                constraint t_history_v_needs_update_ck check (v_needs_update in (0, 1)),
                constraint uk_t_history_user_type_week_day_level unique (username, type, week, day, learn_level)
            )
        ~';
    end if;
    ensure_column('T_HISTORY', 'V', 'v vector(*, *)');
    ensure_column('T_HISTORY', 'V_NEEDS_UPDATE', 'v_needs_update number(1) default 0');
    ensure_column('T_HISTORY', 'LEARN_LEVEL', 'learn_level number(2) default 1 not null');
    ensure_column('T_HISTORY', 'USER_ID', 'user_id number');
    ensure_constraint('T_HISTORY', 'T_HISTORY_V_NEEDS_UPDATE_CK', 'check (v_needs_update in (0, 1))');

    if not table_exists('AI_QA_LIB') then
        execute immediate q'~
            create table ai_qa_lib (
                id number generated always as identity,
                question varchar2(4000) not null,
                answer clob not null,
                source varchar2(200),
                topic_tag varchar2(100),
                created_date date default sysdate,
                blog_status varchar2(20) default '未发布' not null,
                user_id number,
                constraint ai_qa_lib_pk primary key (id),
                constraint ck_ai_qa_lib_blog_status check (blog_status in ('未发布', '已发布', '跳过')),
                constraint ck_topic_tag check (topic_tag is null or regexp_like(topic_tag, '^[a-zA-Z0-9_,[:space:]]+$'))
            )
        ~';
    end if;
    ensure_column('AI_QA_LIB', 'USER_ID', 'user_id number');
    ensure_column('AI_QA_LIB', 'BLOG_STATUS', q'~blog_status varchar2(20) default '未发布' not null~');

    if not table_exists('AI_TODO_ITEMS') then
        execute immediate q'~
            create table ai_todo_items (
                id number generated always as identity,
                title clob not null,
                content clob not null,
                source varchar2(200),
                topic_tag varchar2(100),
                created_at timestamp default systimestamp not null,
                updated_at timestamp,
                todo_status varchar2(20) default '待处理' not null,
                user_id number,
                pinned_at timestamp,
                constraint ai_todo_items_pk primary key (id),
                constraint ai_todo_items_status_ck check (todo_status in ('待处理', '处理中', '已完成'))
            )
        ~';
    end if;
    ensure_column('AI_TODO_ITEMS', 'USER_ID', 'user_id number');
    ensure_column('AI_TODO_ITEMS', 'PINNED_AT', 'pinned_at timestamp');

    if not table_exists('AI_BLOG_FACTORY') then
        execute immediate q'~
            create table ai_blog_factory (
                id number generated always as identity,
                knowledge_id number not null,
                task_content clob not null,
                question_snapshot clob not null,
                answer_snapshot clob not null,
                source_snapshot varchar2(200),
                topic_tag_snapshot varchar2(100),
                blog_status_snapshot varchar2(20),
                copied_at timestamp default systimestamp not null,
                factory_status varchar2(20) default '待处理' not null,
                article_markdown clob,
                article_title varchar2(300),
                article_file_path varchar2(500),
                article_checksum varchar2(64),
                article_saved_at timestamp,
                user_id number,
                remote_post_id varchar2(100),
                remote_publish_config_id number,
                remote_publish_state varchar2(20),
                remote_submission_option varchar2(30),
                remote_categories_snapshot varchar2(2000),
                remote_tags_snapshot varchar2(2000),
                remote_published_at timestamp,
                remote_last_synced_at timestamp,
                assist_summary varchar2(100 char),
                cover_image_markdown varchar2(2000),
                v vector(*, *),
                v_needs_update number(1) default 1 not null,
                cover_prompt_snapshot clob,
                constraint ai_blog_factory_pk primary key (id),
                constraint ai_blog_factory_v_needs_update_ck check (v_needs_update in (0, 1))
            )
        ~';
    end if;
    ensure_column('AI_BLOG_FACTORY', 'FACTORY_STATUS', q'~factory_status varchar2(20) default '待处理' not null~');
    ensure_column('AI_BLOG_FACTORY', 'ARTICLE_MARKDOWN', 'article_markdown clob');
    ensure_column('AI_BLOG_FACTORY', 'ARTICLE_TITLE', 'article_title varchar2(300)');
    ensure_column('AI_BLOG_FACTORY', 'ARTICLE_FILE_PATH', 'article_file_path varchar2(500)');
    ensure_column('AI_BLOG_FACTORY', 'ARTICLE_CHECKSUM', 'article_checksum varchar2(64)');
    ensure_column('AI_BLOG_FACTORY', 'ARTICLE_SAVED_AT', 'article_saved_at timestamp');
    ensure_column('AI_BLOG_FACTORY', 'USER_ID', 'user_id number');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_POST_ID', 'remote_post_id varchar2(100)');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_PUBLISH_CONFIG_ID', 'remote_publish_config_id number');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_PUBLISH_STATE', 'remote_publish_state varchar2(20)');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_SUBMISSION_OPTION', 'remote_submission_option varchar2(30)');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_CATEGORIES_SNAPSHOT', 'remote_categories_snapshot varchar2(2000)');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_TAGS_SNAPSHOT', 'remote_tags_snapshot varchar2(2000)');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_PUBLISHED_AT', 'remote_published_at timestamp');
    ensure_column('AI_BLOG_FACTORY', 'REMOTE_LAST_SYNCED_AT', 'remote_last_synced_at timestamp');
    ensure_column('AI_BLOG_FACTORY', 'ASSIST_SUMMARY', 'assist_summary varchar2(100 char)');
    ensure_column('AI_BLOG_FACTORY', 'COVER_IMAGE_MARKDOWN', 'cover_image_markdown varchar2(2000)');
    ensure_column('AI_BLOG_FACTORY', 'V', 'v vector(*, *)');
    ensure_column('AI_BLOG_FACTORY', 'V_NEEDS_UPDATE', 'v_needs_update number(1) default 1 not null');
    ensure_column('AI_BLOG_FACTORY', 'COVER_PROMPT_SNAPSHOT', 'cover_prompt_snapshot clob');
    execute immediate 'alter table ai_blog_factory modify (assist_summary varchar2(100 char))';

    if not table_exists('T_ENGLISH') then
        execute immediate q'~
            create table t_english (
                english_id number generated by default as identity,
                sequence_no number,
                category varchar2(50),
                base_expression varchar2(50),
                professional_sentence varchar2(255),
                chinese_translation varchar2(255),
                full_script varchar2(4000),
                is_flagged number(1) default 0 not null,
                title varchar2(200),
                user_id number,
                created_at timestamp default systimestamp not null,
                updated_at timestamp default systimestamp not null,
                v vector(*, *),
                v_needs_update number(1) default 1 not null,
                card_sections json,
                constraint t_english_pk primary key (english_id),
                constraint t_english_is_flagged_ck check (is_flagged in (0, 1)),
                constraint t_english_v_needs_update_ck check (v_needs_update in (0, 1))
            )
        ~';
    end if;
    ensure_column('T_ENGLISH', 'USER_ID', 'user_id number');
    ensure_column('T_ENGLISH', 'CREATED_AT', 'created_at timestamp default systimestamp not null');
    ensure_column('T_ENGLISH', 'UPDATED_AT', 'updated_at timestamp default systimestamp not null');
    ensure_column('T_ENGLISH', 'V', 'v vector(*, *)');
    ensure_column('T_ENGLISH', 'V_NEEDS_UPDATE', 'v_needs_update number(1) default 1 not null');
    ensure_column('T_ENGLISH', 'CARD_SECTIONS', 'card_sections json');
    make_nullable_if_needed('T_ENGLISH', 'BASE_EXPRESSION');

    ensure_index('T_CURRENT_USER_TYPE_IDX', 'create index t_current_user_type_idx on t_current (user_id, type)');
    ensure_index('T_CURRENT_USER_WEEK_DAY_IDX', 'create index t_current_user_week_day_idx on t_current (user_id, week, day)');
    ensure_index('T_HISTORY_USER_DATE_IDX', 'create index t_history_user_date_idx on t_history (user_id, history_date desc)');
    ensure_index('T_HISTORY_USER_TYPE_WEEK_DAY_IDX', 'create index t_history_user_type_week_day_idx on t_history (user_id, type, week, day)');
    ensure_index('AI_QA_LIB_USER_STATUS_ID_IDX', 'create index ai_qa_lib_user_status_id_idx on ai_qa_lib (user_id, blog_status, id desc)');
    ensure_index('AI_TODO_ITEMS_USER_PIN_CREATED_IDX', 'create index ai_todo_items_user_pin_created_idx on ai_todo_items (user_id, todo_status, pinned_at desc, created_at desc)');
    ensure_index('AI_TODO_ITEMS_STATUS_IDX', 'create index ai_todo_items_status_idx on ai_todo_items (todo_status, created_at)');
    ensure_index('AI_TODO_ITEMS_USER_STATUS_CREATED_IDX', 'create index ai_todo_items_user_status_created_idx on ai_todo_items (user_id, todo_status, created_at desc)');
    ensure_index('AI_BLOG_FACTORY_KID_IDX', 'create index ai_blog_factory_kid_idx on ai_blog_factory (knowledge_id, copied_at)');
    ensure_index('T_ENGLISH_USER_FLAG_ID_IDX', 'create index t_english_user_flag_id_idx on t_english (user_id, is_flagged, english_id desc)');
    ensure_index('T_ENGLISH_USER_SEQUENCE_IDX', 'create index t_english_user_sequence_idx on t_english (user_id, sequence_no desc, english_id desc)');

    merge into tk_schema_migrations target
    using (select '001' migration_id, 'Core business tables' description from dual) source
    on (target.migration_id = source.migration_id)
    when matched then update set target.description = source.description
    when not matched then insert (migration_id, description) values (source.migration_id, source.description);
    commit;
end;
/
