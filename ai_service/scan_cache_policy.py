"""Keep recognition age separate from repeated cache reads."""


def can_reuse_observation(now, previous, has_direct_plate, core_coverage):
    age = now - previous.get('timestamp', 0)
    return (0 <= age <= 10.0 and not has_direct_plate
            and core_coverage is not None and core_coverage >= 0.42)


def observation_timestamp(now, previous, reused):
    if reused:
        return previous.get('timestamp', 0)
    return now


def observation_votes(previous, plate, reused):
    if reused:
        return previous.get('vote_count', 0)
    if plate and previous.get('result', {}).get('plate') == plate:
        return previous.get('vote_count', 0) + 1
    return 1 if plate else 0
