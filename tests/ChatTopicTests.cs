using Workout.Api.Services.AI.Agent;
using Xunit;

public class ChatTopicTests
{
    [Fact]
    public void Chat_limits_answers_and_tools_to_supported_topics()
    {
        var instructions = AiAgentPrompt.Instructions;
        Assert.Contains("Only help with training, exercise, fitness, recovery and workout tracking", instructions);
        Assert.Contains("do not answer, call tools or propose actions", instructions);
        Assert.Contains("handle only the relevant parts", instructions);
    }
}
