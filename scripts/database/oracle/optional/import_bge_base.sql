whenever sqlerror exit sql.sqlcode rollback
set verify off
set serveroutput on size unlimited

-- Edit these values before execution. The Oracle DIRECTORY object must already
-- exist and the current schema must have READ privilege on it.
define model_directory = TK_MODEL_DIR
define model_file = bge-base.onnx

declare
    v_count number;
begin
    select count(*) into v_count
    from user_mining_models
    where model_name = 'BGE_BASE';

    if v_count = 0 then
        dbms_vector.load_onnx_model(
            directory => '&model_directory',
            file_name => '&model_file',
            model_name => 'BGE_BASE',
            metadata => json('{
                "function": "embedding",
                "embeddingOutput": "embedding",
                "input": {"input": ["DATA"]}
            }')
        );
        dbms_output.put_line('BGE_BASE imported.');
    else
        dbms_output.put_line('BGE_BASE already exists; import skipped.');
    end if;

    dbms_scheduler.enable('TK_REFRESH_VECTORS_8H');
end;
/
