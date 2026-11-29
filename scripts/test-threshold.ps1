# Sends 11 enquiries for one property to prove the "more than 10 enquiries" trigger.
# Usage:  .\scripts\test-threshold.ps1            (uses http://localhost:3003, property 4)
#         .\scripts\test-threshold.ps1 -BaseUrl http://<public-ip> -PropertyId 2
param(
  [string]$BaseUrl = "http://localhost:3003",
  [int]$PropertyId = 4
)
for ($i = 1; $i -le 11; $i++) {
  $body = @{
    property_id          = $PropertyId
    customer_name        = "Test Customer $i"
    customer_email       = "customer$i@example.com"
    contact_number       = "+94 71 000 00$('{0:D2}' -f $i)"
    preferred_viewing_at = "2026-12-10 10:00:00"
    enquiry_message      = "Is this property still available? (test $i)"
  } | ConvertTo-Json
  $r = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/enquiries" -ContentType "application/json" -Body $body
  Write-Host "Enquiry $($r.enquiry_id): total for property $PropertyId = $($r.total_enquiries_for_property), function triggered = $($r.function_triggered)"
}
