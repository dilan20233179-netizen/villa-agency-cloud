# Simulates realistic visitor behaviour so the dashboards have enough data to show trends.
# Usage: .\scripts\generate-traffic.ps1 [-BaseUrl http://localhost:8080] [-Visitors 150]
param([string]$BaseUrl = "http://localhost:8080", [int]$Visitors = 150)

$props = @(
  @{id=1; type="Villa";     city="Kandy";        price=185000000},
  @{id=2; type="Villa";     city="Kandy";        price=120000000},
  @{id=3; type="Villa";     city="Colombo";      price=145000000},
  @{id=4; type="Apartment"; city="Colombo";      price=58500000},
  @{id=5; type="Penthouse"; city="Galle";        price=92500000},
  @{id=6; type="Condo";     city="Colombo";      price=45000000},
  @{id=7; type="Villa";     city="Nuwara Eliya"; price=98000000},
  @{id=8; type="Villa";     city="Bentota";      price=152000000},
  @{id=9; type="Villa";     city="Ella";         price=214500000}
)
$weights = @(3,2,2,5,3,4,2,2,1)   # apartments/condos in Colombo are most popular
$pool = @(); for ($i=0; $i -lt $props.Count; $i++) { for ($w=0; $w -lt $weights[$i]; $w++) { $pool += $props[$i] } }
function Band($p) { if ($p -lt 50000000) {"Under 50M"} elseif ($p -lt 100000000) {"50M-100M"} elseif ($p -lt 150000000) {"100M-150M"} else {"Over 150M"} }
$pages = "index.html","properties.html","property-details.html","contact.html"
$refs = "https://www.google.com/","https://www.facebook.com/","https://ikman.lk/","",""
$widths = 390,412,768,1366,1920

function Send($evt) {
  try { Invoke-RestMethod -Method Post -Uri "$BaseUrl/track" -ContentType "application/json" -Body ($evt | ConvertTo-Json -Compress) | Out-Null } catch {}
}

for ($v=1; $v -le $Visitors; $v++) {
  $sid = [guid]::NewGuid().ToString(); $vid = [guid]::NewGuid().ToString()
  $w = Get-Random $widths; $ref = Get-Random $refs
  $base = @{session_id=$sid; visitor_id=$vid; screen_width=$w; referrer=$ref}
  Send ($base + @{event_type="page_view"; page="index.html"})
  if ((Get-Random -Max 100) -lt 60) {
    Send ($base + @{event_type="page_view"; page="properties.html"})
    $f = Get-Random "Apartment","Villa House","Penthouse","Show All","Apartment"
    Send ($base + @{event_type="filter_click"; page="properties.html"; filter_value=$f})
  }
  $n = Get-Random -Minimum 1 -Maximum 4
  for ($k=0; $k -lt $n; $k++) {
    $p = Get-Random $pool
    $info = @{property_id=$p.id; property_type=$p.type; location=$p.city; price_lkr=$p.price; price_band=(Band $p.price)}
    Send ($base + $info + @{event_type="property_view"; page="properties.html"; source="listing_click"})
    Send ($base + $info + @{event_type="property_view"; page="property-details.html"; source="details_page"})
    foreach ($d in 25,50,75,100) { if ((Get-Random -Max 100) -lt (110 - $d)) { Send ($base + @{event_type="scroll_depth"; page="property-details.html"; scroll_depth=$d}) } }
    if ((Get-Random -Max 100) -lt 30) { Send ($base + $info + @{event_type="schedule_visit_click"; page="properties.html"; source="listing_card"}) }
  }
  if ((Get-Random -Max 100) -lt 35) {
    Send ($base + @{event_type="page_view"; page="contact.html"})
    Send ($base + @{event_type="enquiry_form"; page="contact.html"; form_step="start"})
    if ((Get-Random -Max 100) -lt 55) { Send ($base + @{event_type="enquiry_form"; page="contact.html"; form_step="submit"}) }
    Send ($base + @{event_type="contact_click"; page="contact.html"; contact_channel=(Get-Random "phone","email","map","phone")})
  }
  if ($v % 25 -eq 0) { Write-Host "$v visitors simulated" }
}
Write-Host "Done."
