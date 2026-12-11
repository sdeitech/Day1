using SimpleAgent.Agent;

namespace SimpleAgent.Tests;

public class ConversationStoreTests
{
    [Fact]
    public void Same_id_returns_same_conversation()
    {
        var store = new ConversationStore();

        Assert.Same(store.Get("a"), store.Get("a"));
    }

    [Fact]
    public void Different_ids_are_isolated()
    {
        var store = new ConversationStore();
        store.Get("a").Transcript.Add(new ChatTurn("user", "hi", []));

        Assert.Empty(store.Get("b").Transcript);
    }

    [Fact]
    public void Reset_starts_a_fresh_conversation()
    {
        var store = new ConversationStore();
        var first = store.Get("a");
        first.Transcript.Add(new ChatTurn("user", "hi", []));

        store.Reset("a");

        Assert.NotSame(first, store.Get("a"));
        Assert.Empty(store.Get("a").Transcript);
    }

    [Fact]
    public void Reset_of_unknown_id_does_not_throw()
    {
        new ConversationStore().Reset("never-used");
    }
}
