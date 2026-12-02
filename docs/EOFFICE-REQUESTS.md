# Flat Reality Workspace for ChatGPT

The MCP endpoint is `https://kcsxspifrkuhbdmfahoy.supabase.co/functions/v1/workspace-api/mcp`. In the **Flat Reality** catalog, create a custom MCP plugin named **Flat Reality Workspace** and select **OAuth** with client ID metadata discovery. The ChatGPT client metadata URL is `https://chatgpt.com/oauth/client.json`. The plugin is intended for the private workspace catalog.

The MCP server serves its OAuth discovery metadata under `/mcp/.well-known/`. ChatGPT opens Microsoft Entra sign-in directly through Supabase Auth. Each participant must have an active, previously linked Workspace account that has accepted the current Workspace policies. **Profile → Integrations → Disconnect ChatGPT** revokes the Workspace connection.

The plugin provides the guide, shared library links, the connected profile, LevelUp, badges, finance and royalties, activity, and document records. Administrators can look up document records for another participant using an exact ID or company email. Bank account details are masked. Reviewers approve or reject requests in **Workspace → eOffice → Review queue**.

The same date validation applies on the site and in ChatGPT. Both dates count towards the 30-day request limit. Unpaid Mental Health Days have a five-day limit per calendar year. Both paid benefits are currently unavailable.

Deploy the migration before updating `workspace-api` and `workspace-email`. The existing Workspace email job handles submissions and decisions. GitHub Pages serves the three existing eOffice images.

Register the exact return URL used by Microsoft sign-in in **Supabase → Authentication → URL Configuration → Redirect URLs**: `https://kcsxspifrkuhbdmfahoy.supabase.co/functions/v1/workspace-api/oauth/microsoft/callback`.
