<#macro content>
<#assign siteUrl = ((client.baseUrl)!"")?remove_ending("/")>
<div class="auterra-footer">
    <#if siteUrl?has_content>
        <p class="auterra-signup">${msg("auterraNoAccount")} <a href="${siteUrl}/register">${msg("auterraRegister")}</a></p>
    </#if>
    <p class="auterra-note">${msg("auterraSecureNote")}</p>
    <#if siteUrl?has_content>
        <a class="auterra-back" href="${siteUrl}/">&larr; ${msg("auterraBackToSite")}</a>
    </#if>
</div>
</#macro>
