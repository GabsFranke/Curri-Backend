# Manual Security Tests

These tests should be run manually against your deployed application.

## 🔒 Authentication Tests

### Test 1: Access Protected Endpoint Without Token
```bash
curl -X GET https://curri-ai.com/api/v1/users/me

# Expected: 401 Unauthorized
```

### Test 2: Access Protected Endpoint With Invalid Token
```bash
curl -X GET https://curri-ai.com/api/v1/users/me \
  -H "Authorization: Bearer invalid-token-here"

# Expected: 401 Unauthorized
```

### Test 3: Access Public Endpoint
```bash
curl -X GET https://curri-ai.com/api/v1/health

# Expected: 200 OK
```

---

## ⏱️ Rate Limiting Tests

### Test 4: Trigger Rate Limit
```bash
# Send 20 rapid requests
for i in {1..20}; do
  curl -X GET https://curri-ai.com/api/v1/health
  echo "Request $i"
done

# Expected: Some requests return 429 Too Many Requests
```

### Test 5: Check Rate Limit Headers
```bash
curl -I https://curri-ai.com/api/v1/health

# Expected headers:
# X-RateLimit-Limit: 100
# X-RateLimit-Remaining: 99
# X-RateLimit-Reset: <timestamp>
```

---

## 🛡️ Security Headers Tests

### Test 6: Check Security Headers
```bash
curl -I https://curri-ai.com/api/v1/health

# Expected headers:
# X-Content-Type-Options: nosniff
# X-Frame-Options: SAMEORIGIN
# Content-Security-Policy: ...
# Strict-Transport-Security: max-age=...
```

### Test 7: Test HTTPS Redirect
```bash
curl -I http://curri-ai.com

# Expected: 301 or 302 redirect to https://
```

---

## ✅ Input Validation Tests

### Test 8: Send Invalid Data Type
```bash
curl -X POST https://curri-ai.com/api/v1/some-endpoint \
  -H "Content-Type: application/json" \
  -d '{"age": "not-a-number"}'

# Expected: 400 Bad Request with validation error
```

### Test 9: Send Unknown Fields
```bash
curl -X POST https://curri-ai.com/api/v1/some-endpoint \
  -H "Content-Type: application/json" \
  -d '{"validField": "value", "unknownField": "should-be-stripped"}'

# Expected: 400 Bad Request (forbidNonWhitelisted)
```

---

## 📦 Request Size Tests

### Test 10: Send Large Payload
```bash
# Create a 15MB file
dd if=/dev/zero of=large.json bs=1M count=15

curl -X POST https://curri-ai.com/api/v1/some-endpoint \
  -H "Content-Type: application/json" \
  -d @large.json

# Expected: 413 Payload Too Large
```

---

## 🔐 SQL Injection Tests

### Test 11: SQL Injection in URL
```bash
curl -X GET "https://curri-ai.com/api/v1/users/1' OR '1'='1"

# Expected: 400 or 404, NOT database error
```

### Test 12: SQL Injection in Body
```bash
curl -X POST https://curri-ai.com/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "admin'\''--", "password": "anything"}'

# Expected: 400 or 401, NOT database error
```

---

## 🎭 XSS Tests

### Test 13: XSS in Input
```bash
curl -X POST https://curri-ai.com/api/v1/some-endpoint \
  -H "Content-Type: application/json" \
  -d '{"name": "<script>alert(\"XSS\")</script>"}'

# Expected: Input sanitized or rejected
```

### Test 14: XSS in Response
```bash
# Check if response contains unsanitized user input
curl -X GET https://curri-ai.com/api/v1/users/profile

# Expected: No <script> tags in response
```

---

## 🌐 CORS Tests

### Test 15: CORS Preflight
```bash
curl -X OPTIONS https://curri-ai.com/api/v1/health \
  -H "Origin: http://localhost:3000" \
  -H "Access-Control-Request-Method: GET"

# Expected: CORS headers present
# Access-Control-Allow-Origin: http://localhost:3000
# Access-Control-Allow-Credentials: true
```

### Test 16: CORS from Unauthorized Origin
```bash
curl -X GET https://curri-ai.com/api/v1/health \
  -H "Origin: https://evil-site.com"

# Expected: No Access-Control-Allow-Origin header
# OR Access-Control-Allow-Origin: <your-domain>
```

---

## 🔒 HTTPS/TLS Tests

### Test 17: Check TLS Version
```bash
nmap --script ssl-enum-ciphers -p 443 curri-ai.com

# Expected: TLS 1.2 or 1.3 only
```

### Test 18: Check SSL Certificate
```bash
openssl s_client -connect curri-ai.com:443 -servername curri-ai.com

# Expected: Valid certificate, not expired
```

---

## 🎯 Clickjacking Tests

### Test 19: Check X-Frame-Options
```bash
curl -I https://curri-ai.com

# Expected: X-Frame-Options: SAMEORIGIN or DENY
```

### Test 20: Try to Embed in iFrame
Create an HTML file:
```html
<!DOCTYPE html>
<html>
<body>
  <iframe src="https://curri-ai.com"></iframe>
</body>
</html>
```

Open in browser.
**Expected:** iFrame should be blocked or show error

---

## 🔍 Information Disclosure Tests

### Test 21: Check Error Messages
```bash
curl -X GET https://curri-ai.com/api/v1/non-existent

# Expected: Generic error, no stack traces
# Should NOT contain:
# - File paths
# - Database details
# - Internal IPs
# - Stack traces
```

### Test 22: Check Server Header
```bash
curl -I https://curri-ai.com

# Expected: Server header hidden or generic
# Should NOT reveal: "Express", "NestJS", version numbers
```

---

## 🚨 Automated Security Scanning

### Test 23: OWASP ZAP Scan
```bash
# Install OWASP ZAP
# Run automated scan
zap-cli quick-scan https://curri-ai.com

# Review results for vulnerabilities
```

### Test 24: Nikto Scan
```bash
nikto -h https://curri-ai.com

# Review results for common vulnerabilities
```

### Test 25: SSL Labs Test
Visit: https://www.ssllabs.com/ssltest/analyze.html?d=curri-ai.com

**Expected:** Grade A or A+

---

## 📊 Results Tracking

| Test # | Test Name | Status | Notes |
|--------|-----------|--------|-------|
| 1 | Protected endpoint without token | ⏳ | |
| 2 | Invalid token | ⏳ | |
| 3 | Public endpoint | ⏳ | |
| 4 | Rate limiting | ⏳ | |
| 5 | Rate limit headers | ⏳ | |
| 6 | Security headers | ⏳ | |
| 7 | HTTPS redirect | ⏳ | |
| 8 | Invalid data type | ⏳ | |
| 9 | Unknown fields | ⏳ | |
| 10 | Large payload | ⏳ | |
| 11 | SQL injection URL | ⏳ | |
| 12 | SQL injection body | ⏳ | |
| 13 | XSS input | ⏳ | |
| 14 | XSS response | ⏳ | |
| 15 | CORS preflight | ⏳ | |
| 16 | CORS unauthorized | ⏳ | |
| 17 | TLS version | ⏳ | |
| 18 | SSL certificate | ⏳ | |
| 19 | X-Frame-Options | ⏳ | |
| 20 | iFrame embedding | ⏳ | |
| 21 | Error messages | ⏳ | |
| 22 | Server header | ⏳ | |
| 23 | OWASP ZAP | ⏳ | |
| 24 | Nikto scan | ⏳ | |
| 25 | SSL Labs | ⏳ | |

**Legend:**
- ⏳ Not tested
- ✅ Passed
- ❌ Failed
- ⚠️ Warning

---

## 🎯 Priority

**Before Launch:**
- Tests 1-9 (Authentication, Rate Limiting, Headers, Validation)
- Test 17-18 (TLS/SSL)
- Test 25 (SSL Labs)

**After Launch:**
- Tests 10-16 (Size limits, Injection, CORS)
- Tests 19-22 (Clickjacking, Info disclosure)
- Tests 23-24 (Automated scans)

---

## 📝 Notes

- Run these tests against **staging** first, then production
- Some tests may trigger alerts - notify your team
- Document any failures and remediation steps
- Re-run tests after security updates
- Consider running automated scans weekly
