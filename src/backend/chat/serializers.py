from rest_framework import serializers


class ChatRequestSerializer(serializers.Serializer):
    session_id = serializers.UUIDField(required=False, allow_null=True)
    # Hard cap at the transport layer; the agent's input guardrail applies the
    # configured (smaller) limit with a friendly message.
    message = serializers.CharField(max_length=10000, allow_blank=True, trim_whitespace=False)
