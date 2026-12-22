from rest_framework import serializers


class AvailabilityQuerySerializer(serializers.Serializer):
    date = serializers.DateField()


class ClinicSearchQuerySerializer(serializers.Serializer):
    specialty = serializers.CharField(required=False, allow_blank=True, max_length=80)
    city = serializers.CharField(required=False, allow_blank=True, max_length=80)


class CatalogQuerySerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["product", "class"], default="product")
    q = serializers.CharField(required=False, allow_blank=True, max_length=100)
