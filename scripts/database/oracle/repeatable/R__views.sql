prompt --- Repeatable views ---

declare
    v_view_count number;
begin
    select count(*) into v_view_count from user_views where view_name = 'V_LLM_USAGE';
    if v_view_count = 0 then
        execute immediate q'~
            create view v_llm_usage as
            select sample_time,
                   used_amount,
                   total_budget,
                   remaining_budget,
                   budget_duration,
                   next_reset_at
            from tk_llm_usage_samples
        ~';
    end if;
end;
/
