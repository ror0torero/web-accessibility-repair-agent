# Development verification record

| Check | Current evidence |
| --- | --- |
| Dependency lock structure | Matches package manifest and pinned integrity entries |
| Unit and local integration suite | 17 passing on Windows with Node 24.22.1 |
| Corpus design | 40 labeled synthetic scenarios |
| Dependency installation | Managed session rejected registry requests with EACCES |
| Type checks and browser assertions | Pending dependency installation |
| Four-outcome demo, benchmark rates and screenshots | Pending Chromium execution |
| Docker Compose | Docker engine pipe access denied in the managed session |
| Hosted GitHub Actions and release | Workflow is present. Hosted CI and version 1.0.0 are pending |

The local integration suite uses a real SQLite database and a loopback HTTP server. It supplies synthetic evidence to exercise the approval transaction and stale export behavior. It does not claim a measured Chromium repair rate.

## Dashboard manual test plan

| Scenario | Expected | Observed |
| --- | --- | --- |
| Tab from initial load | Focus reaches the skip link first, followed by language and audit inputs | Pending |
| Switch language | Document language changes to Hindi and the main workflow uses Hindi labels | Pending |
| Start and complete an audit with NVDA | Status announces once per transition, then headings and findings are navigable | Pending |
| Review at 200% and 400% zoom | At narrow effective width, report, diff and decision actions remain accessible | Pending |
| Read the expanded source diff with NVDA | The reader can enter and leave the disclosure and read each source line | Pending |

Run the manual checks in Windows with current NVDA and Chromium or Edge, recording their versions. The scripted browser checks exercise English and Hindi labels, first keyboard stops, axe, and a narrow viewport. Manual screen-reader and true browser zoom checks are separate evidence. An illustrated PDF with actual screenshots follows a verified demo.
