prompt --- Repeatable triggers and packages ---

create or replace trigger tri_t_current
after insert or update or delete on t_current
for each row
declare
    v_current_date date := sysdate;
begin
    if inserting then
        insert into t_history (type, week, day, content, username, user_id, history_date, learn_level)
        values (:new.type, :new.week, :new.day, :new.content, :new.username, :new.user_id, v_current_date, :new.learn_level);
    elsif updating then
        merge into t_history h
        using (
            select :new.type type,
                   :new.week week,
                   :new.day day,
                   :new.username username,
                   :new.user_id user_id,
                   :new.learn_level learn_level
            from dual
        ) source
        on (h.type = source.type and h.week = source.week and h.day = source.day and h.username = source.username)
        when matched then update set
            h.content = :new.content,
            h.history_date = v_current_date,
            h.v = null,
            h.v_needs_update = 1,
            h.learn_level = source.learn_level,
            h.user_id = source.user_id
        when not matched then insert (type, week, day, content, username, user_id, history_date, learn_level, v_needs_update)
        values (:new.type, :new.week, :new.day, :new.content, :new.username, source.user_id, v_current_date, source.learn_level, 1);
    elsif deleting then
        insert into t_history (type, week, day, content, username, user_id, history_date, learn_level, v_needs_update)
        values (:old.type, :old.week, :old.day, :old.content, :old.username, :old.user_id, v_current_date, :old.learn_level, 1);
    end if;
end;
/

create or replace package tk_vector_maintenance as
    procedure refresh_history_vectors;
    procedure refresh_english_vectors;
    procedure refresh_blog_factory_vectors;
end tk_vector_maintenance;
/

create or replace package body tk_vector_maintenance as
    procedure require_bge_base is
        v_count number;
    begin
        select count(*) into v_count
        from user_mining_models
        where model_name = 'BGE_BASE'
          and mining_function = 'EMBEDDING';

        if v_count = 0 then
            raise_application_error(-20010, 'BGE_BASE embedding model is not installed. Run optional/import_bge_base.sql first.');
        end if;
    end;

    procedure refresh_history_vectors is
    begin
        require_bge_base;
        for item in (
            select rowid rid, content
            from t_history
            where content is not null and (v is null or v_needs_update = 1)
        ) loop
            execute immediate q'~
                update t_history
                set v = vector_embedding(BGE_BASE using :content as data),
                    v_needs_update = 0
                where rowid = :rid
            ~' using item.content, item.rid;
        end loop;
        commit;
    end;

    procedure refresh_english_vectors is
    begin
        require_bge_base;
        for item in (
            select rowid rid, full_script
            from t_english
            where full_script is not null and (v is null or v_needs_update = 1)
        ) loop
            execute immediate q'~
                update t_english
                set v = vector_embedding(BGE_BASE using :content as data),
                    v_needs_update = 0
                where rowid = :rid
            ~' using item.full_script, item.rid;
        end loop;
        commit;
    end;

    procedure refresh_blog_factory_vectors is
    begin
        require_bge_base;
        for item in (
            select rowid rid, task_content
            from ai_blog_factory
            where task_content is not null and (v is null or v_needs_update = 1)
        ) loop
            execute immediate q'~
                update ai_blog_factory
                set v = vector_embedding(BGE_BASE using :content as data),
                    v_needs_update = 0
                where rowid = :rid
            ~' using item.task_content, item.rid;
        end loop;
        commit;
    end;
end tk_vector_maintenance;
/
