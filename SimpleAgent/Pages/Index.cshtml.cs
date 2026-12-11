using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using Microsoft.AspNetCore.RateLimiting;
using SimpleAgent.Agent;

namespace SimpleAgent.Pages;

[EnableRateLimiting("chat")]
public class IndexModel(ChatAgent agent) : PageModel
{
    private const string CookieName = "agent-cid";

    public IReadOnlyList<ChatTurn> Transcript { get; private set; } = [];

    public void OnGet() => Transcript = agent.GetTranscript(ConversationId());

    /// <summary>Called by the chat box via fetch(); returns JSON.</summary>
    public async Task<IActionResult> OnPostAskAsync([FromForm] string? message, CancellationToken ct)
    {
        var reply = await agent.AskAsync(ConversationId(), message, ct);
        return new JsonResult(new { text = reply.Text, tools = reply.ToolsUsed, notice = reply.IsNotice });
    }

    public IActionResult OnPostReset()
    {
        agent.Reset(ConversationId());
        Response.Cookies.Delete(CookieName);
        return RedirectToPage();
    }

    /// <summary>Anonymous per-browser conversation id kept in an HttpOnly cookie.</summary>
    private string ConversationId()
    {
        if (Request.Cookies.TryGetValue(CookieName, out var id) && Guid.TryParse(id, out _)) return id;

        id = Guid.NewGuid().ToString("N");
        Response.Cookies.Append(CookieName, id, new CookieOptions
        {
            HttpOnly = true,
            Secure = Request.IsHttps,
            SameSite = SameSiteMode.Strict,
            IsEssential = true,
        });
        return id;
    }
}
