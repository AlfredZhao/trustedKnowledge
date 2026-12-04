prompt --- Repeatable system seed data ---

merge into tk_module_access target
using (
    select 'aiGraph' module_code, 'SUPER_ADMIN_ONLY' access_level from dual union all
    select 'historyAsk', 'SUPER_ADMIN_ONLY' from dual union all
    select 'aiCoding', 'SUPER_ADMIN_ONLY' from dual union all
    select 'usage', 'SUPER_ADMIN_ONLY' from dual
) source
on (target.module_code = source.module_code)
when matched then update set
    target.access_level = coalesce(target.access_level, source.access_level),
    target.updated_at = case when target.access_level is null then systimestamp else target.updated_at end
when not matched then insert (module_code, access_level)
values (source.module_code, source.access_level);

commit;
