def test_available_units(anonymous_client):
    response = anonymous_client.lookup("brass")
    assert response.status_code == 200
    assert response.json() == {"units": 7}


def test_unknown_material(anonymous_client):
    assert anonymous_client.lookup("missing").status_code == 404
