package cn.campusguard;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.util.List;

final class PlanningInputs {
    private PlanningInputs() {}
    private static final String ID="[1-9][0-9]{0,18}";
    private static final String TIME="([01][0-9]|2[0-3]):[0-5][0-9]";

    record Template(@NotBlank @Size(max=80) String requestId, @NotNull @Pattern(regexp=ID) String areaId,
                    @NotBlank @Size(max=100) String name) {}
    record Check(@NotBlank @Size(max=128) String key, @NotBlank @Size(max=128) String name,
                 @NotBlank @Size(max=500) String standard, @NotBlank @Size(max=128) String category,
                 @NotNull @Min(1) @Max(6) Integer minAbnormalPhotos) {}
    record Revision(@NotBlank @Size(max=80) String requestId, @NotNull @PositiveOrZero Long version,
                    @NotEmpty @Size(max=100) List<@Valid @NotNull Check> items) {}
    record Stop(@NotBlank @Size(max=80) String requestId, @NotNull @PositiveOrZero Long version,
                @NotBlank @Size(max=500) String reason) {}
    record Publish(@NotBlank @Size(max=80) String requestId, @NotNull @PositiveOrZero Long version,
                   @NotNull LocalDate from, @NotNull LocalDate to) {}
    record RoutePoint(@NotNull @Pattern(regexp=ID) String pointId,
                      @NotNull @Pattern(regexp=ID) String templateVersionId,
                      @NotNull @PositiveOrZero Integer seq) {}
    record Location(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
                    @DecimalMin("-90") @DecimalMax("90") java.math.BigDecimal latitude,
                    @DecimalMin("-180") @DecimalMax("180") java.math.BigDecimal longitude,
                    Boolean clear) {}
    record Route(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
                 @NotNull @Pattern(regexp=ID) String areaId,@NotBlank @Size(max=100) String name,
                 @NotEmpty @Size(max=100) List<@NotNull @Valid RoutePoint> points) {}
    record Schedule(@NotNull @Pattern(regexp="once|weekly") String type, LocalDate serviceDate,
                    LocalDate from, LocalDate to, List<@NotNull @Min(1) @Max(7) Integer> weekdays) {}
    record Plan(@NotBlank @Size(max=80) String requestId,
                @NotNull @Pattern(regexp=ID) String areaId, @NotNull @Pattern(regexp=ID) String ownerId,
                @NotBlank @Size(max=64) String shiftKey,
                @NotNull @Pattern(regexp=TIME) String startLocal,
                @NotNull @Pattern(regexp=TIME) String endLocal,
                @NotNull @Valid Schedule schedule,
                @Size(min=1,max=100) List<@NotNull @Valid RoutePoint> points,
                @Pattern(regexp=ID) String routeId,@Positive Integer routeVersion) {}
}
