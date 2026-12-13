-- Cancellazione DEFINITIVA (non reversibile) dei vecchi Cerchi demo e di prova.
delete from public.houses
where lower(trim(name)) = 'casa aurora'
   or lower(trim(state_json->'house'->>'name')) = 'casa aurora'
   or name like 'Test Cerchio v3%'
returning invite_code, name;
