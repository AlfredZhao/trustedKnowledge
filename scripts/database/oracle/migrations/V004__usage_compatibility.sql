prompt --- V004 LLM usage compatibility source ---

declare
    v_count number;
begin
    select count(*) into v_count from user_tables where table_name = 'TK_LLM_USAGE_SAMPLES';
    if v_count = 0 then
        execute immediate q'~
            create table tk_llm_usage_samples (
                sample_time timestamp not null,
                used_amount number,
                total_budget number,
                remaining_budget number,
                budget_duration varchar2(30),
                next_reset_at timestamp with time zone,
                constraint tk_llm_usage_samples_pk primary key (sample_time)
            )
        ~';
    end if;

    merge into tk_schema_migrations target
    using (select '004' migration_id, 'LLM usage compatibility source' description from dual) source
    on (target.migration_id = source.migration_id)
    when matched then update set target.description = source.description
    when not matched then insert (migration_id, description) values (source.migration_id, source.description);
    commit;
end;
/
