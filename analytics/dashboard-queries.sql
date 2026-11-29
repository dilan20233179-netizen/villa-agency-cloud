-- KandyHomes Metabase dashboard: one SQL question per card (database: kandyhomes)

-- Card 1: Property demand by type and city  (visualisation: Bar, stacked by city)
SELECT property_type, location AS city, count() AS views
FROM kandyhomes.web_events
WHERE event_type = 'property_view' AND property_type != ''
GROUP BY property_type, city
ORDER BY views DESC;

-- Card 2: Most viewed listings  (visualisation: Table / Row chart)
SELECT property_id, any(property_type) AS type, any(location) AS city,
       any(price_band) AS price_band, count() AS views,
       countIf(event_type = 'schedule_visit_click') AS visit_requests
FROM kandyhomes.web_events
WHERE property_id IS NOT NULL AND event_type IN ('property_view', 'schedule_visit_click')
GROUP BY property_id
ORDER BY views DESC
LIMIT 10;

-- Card 3: Interest by price band (LKR)  (visualisation: Pie / Donut)
SELECT price_band, uniqExact(session_id) AS interested_sessions
FROM kandyhomes.web_events
WHERE event_type = 'property_view' AND price_band != ''
GROUP BY price_band
ORDER BY interested_sessions DESC;

-- Card 4: Enquiry conversion funnel  (visualisation: Funnel)
SELECT step, sessions FROM (
  SELECT 'Visited site' AS step, 1 AS ord, uniqExact(session_id) AS sessions FROM kandyhomes.web_events WHERE event_type = 'page_view'
  UNION ALL SELECT 'Viewed a property', 2, uniqExact(session_id) FROM kandyhomes.web_events WHERE event_type = 'property_view'
  UNION ALL SELECT 'Clicked Schedule a visit', 3, uniqExact(session_id) FROM kandyhomes.web_events WHERE event_type = 'schedule_visit_click'
  UNION ALL SELECT 'Started enquiry form', 4, uniqExact(session_id) FROM kandyhomes.web_events WHERE event_type = 'enquiry_form' AND form_step = 'start'
  UNION ALL SELECT 'Submitted enquiry', 5, uniqExact(session_id) FROM kandyhomes.web_events WHERE event_type = 'enquiry_form' AND form_step = 'submit'
)
ORDER BY ord;

-- Card 5: Property-type filter usage  (visualisation: Bar)
SELECT filter_value, count() AS clicks
FROM kandyhomes.web_events
WHERE event_type = 'filter_click'
GROUP BY filter_value
ORDER BY clicks DESC;

-- Card 6: How visitors try to contact agents  (visualisation: Pie)
SELECT contact_channel, count() AS clicks
FROM kandyhomes.web_events
WHERE event_type = 'contact_click'
GROUP BY contact_channel;

-- Card 7: Listing engagement - scroll depth on property pages  (visualisation: Bar)
SELECT concat(toString(scroll_depth), '%') AS depth, uniqExact(session_id) AS sessions
FROM kandyhomes.web_events
WHERE event_type = 'scroll_depth'
GROUP BY scroll_depth
ORDER BY scroll_depth;

-- Card 8: Activity over time (real-time)  (visualisation: Line)
SELECT toStartOfFiveMinutes(event_time) AS time, event_type, count() AS events
FROM kandyhomes.web_events
WHERE event_time > now() - INTERVAL 1 DAY
GROUP BY time, event_type
ORDER BY time;

-- Card 9: Device mix  (visualisation: Pie)
SELECT device_type, uniqExact(session_id) AS sessions
FROM kandyhomes.web_events
GROUP BY device_type;
