prompt --- Repeatable vector refresh scheduler ---

declare
    v_job_count number;
    v_model_count number;
begin
    select count(*) into v_model_count
    from user_mining_models
    where model_name = 'BGE_BASE' and mining_function = 'EMBEDDING';

    select count(*) into v_job_count
    from user_scheduler_jobs
    where job_name = 'TK_REFRESH_VECTORS_8H';

    if v_job_count = 0 then
        dbms_scheduler.create_job(
            job_name => 'TK_REFRESH_VECTORS_8H',
            job_type => 'PLSQL_BLOCK',
            job_action => q'~begin
                tk_vector_maintenance.refresh_history_vectors;
                tk_vector_maintenance.refresh_english_vectors;
                tk_vector_maintenance.refresh_blog_factory_vectors;
            end;~',
            repeat_interval => 'FREQ=DAILY;BYHOUR=2,10,18;BYMINUTE=0;BYSECOND=0',
            enabled => v_model_count > 0,
            auto_drop => false,
            comments => 'Trusted Knowledge vector refresh every eight hours'
        );
    else
        dbms_scheduler.set_attribute('TK_REFRESH_VECTORS_8H', 'job_action', q'~begin
            tk_vector_maintenance.refresh_history_vectors;
            tk_vector_maintenance.refresh_english_vectors;
            tk_vector_maintenance.refresh_blog_factory_vectors;
        end;~');
        dbms_scheduler.set_attribute('TK_REFRESH_VECTORS_8H', 'repeat_interval', 'FREQ=DAILY;BYHOUR=2,10,18;BYMINUTE=0;BYSECOND=0');
        if v_model_count > 0 then
            dbms_scheduler.enable('TK_REFRESH_VECTORS_8H');
        else
            dbms_scheduler.disable('TK_REFRESH_VECTORS_8H', force => true);
        end if;
    end if;

    if v_model_count = 0 then
        dbms_output.put_line('BGE_BASE is not installed; semantic search and vector refresh remain disabled.');
    end if;
end;
/
