-- Run in the Supabase dashboard SQL editor (production project), then "Download CSV".
-- Saves every encounter with its route and bus model, in San Diego local time.
-- Location columns are intentionally left out.
select
  e.created_at,
  (e.created_at at time zone 'America/Los_Angeles') as local_time,
  e.type,
  e.agency,
  e.bus_number,
  r.route,
  r.name as route_name,
  m.manufacturer,
  m.model,
  m.year_introduced,
  m.fuel_type,
  m.length_ft
from encounters e
left join bus_routes r on r.id = e.route_id
left join bus_models m on m.id = e.bus_model_id
order by e.created_at;
T