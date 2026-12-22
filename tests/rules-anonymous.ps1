# MY P.A. negative security test: anonymous (signed-out) access to Firestore must be denied.
# Run from PowerShell:  powershell -ExecutionPolicy Bypass -File tests\rules-anonymous.ps1
# Every line should end in "403 PERMISSION_DENIED". Any "ALLOWED" is a security failure.
$project = 'mypa-f610f'
$base = "https://firestore.googleapis.com/v1/projects/$project/databases/(default)/documents"

function Test-Req($method, $url, $body) {
  try {
    $r = Invoke-WebRequest -Method $method -Uri $url -Body $body -ContentType 'application/json' -UseBasicParsing -ErrorAction Stop
    return "$($r.StatusCode) ALLOWED"
  } catch {
    $code = $_.Exception.Response.StatusCode.value__
    $msg = ''
    try { $sr = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream()); $msg = ($sr.ReadToEnd() | ConvertFrom-Json).error.status } catch {}
    return "$code $msg"
  }
}

$cases = @(
  @('GET',   "$base/users/someUserId", $null, 'read a user profile'),
  @('GET',   "$base/users", $null, 'list all users'),
  @('GET',   "$base/users/someUserId/meta/vault", $null, 'read vault key material'),
  @('GET',   "$base/users/someUserId/vault", $null, 'list vault items'),
  @('GET',   "$base/users/someUserId/files/f1/chunks/0", $null, 'read a file chunk'),
  @('POST',  "$base/users/someUserId/schedules?documentId=x1", '{"fields":{"title":{"stringValue":"x"}}}', 'create a schedule item'),
  @('GET',   "$base/users/someUserId/birthdays", $null, 'list birthdays'),
  @('POST',  "$base/users/someUserId/birthdays?documentId=b1", '{"fields":{"name":{"stringValue":"x"},"day":{"integerValue":"1"},"month":{"integerValue":"1"}}}', 'create a birthday'),
  @('GET',   "$base/quotas/someUserId", $null, 'read a quota'),
  @('PATCH', "$base/quotas/someUserId", '{"fields":{"bytes":{"integerValue":"999999999999"}}}', 'raise a quota'),
  @('GET',   "$base/anything/doc", $null, 'read an unknown collection')
)
$fail = 0
foreach ($c in $cases) {
  $res = Test-Req $c[0] $c[1] $c[2]
  if ($res -like '*ALLOWED*') { $fail++ }
  '{0,-28} {1}' -f $c[3], $res
}
if ($fail) { "FAILED: $fail request(s) were allowed." ; exit 1 } else { 'PASSED: every anonymous request was denied.' }
