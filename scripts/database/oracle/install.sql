whenever sqlerror exit sql.sqlcode rollback

set define off
set verify off
set feedback on
set serveroutput on size unlimited

prompt === Trusted Knowledge Oracle schema installation / upgrade ===

@@preflight.sql
@@bootstrap.sql
@@migrations/V001__core_business_tables.sql
@@migrations/V002__identity_and_feature_tables.sql
@@migrations/V003__ai_configuration_tables.sql
@@migrations/V004__usage_compatibility.sql
@@repeatable/R__seed_data.sql
@@repeatable/R__views.sql
@@repeatable/R__program_units.sql
@@repeatable/R__scheduler.sql
@@verify.sql

prompt === Trusted Knowledge Oracle schema is ready ===
