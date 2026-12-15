namespace ClinicFlowerAgent.Agents;

public static class ToolSchema
{
    public static object Create(string name, string description, object parameters) => new
    {
        type = "function",
        function = new { name, description, parameters }
    };
}
